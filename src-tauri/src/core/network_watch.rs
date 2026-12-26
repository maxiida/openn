//! Re-apply the system proxy when macOS gains or switches its primary network service.
//!
//! Proxy settings live per network service. A write that found no service wrote nothing, and a
//! switch to another service leaves the proxy on the old one; both need the write repeated.
//!
//! The same event re-checks IPv6: TUN accepts IPv6 connections even on a network that cannot
//! route them, so apps that dial IPv6 addresses directly stall instead of falling back to IPv4.

use crate::{
    config::Config,
    core::{CoreManager, handle, proxy_control},
    process::AsyncHandler,
};
use clash_verge_logging::{Type, logging};
use network_interface::{Addr, NetworkInterface, NetworkInterfaceConfig as _};
use parking_lot::Mutex;
use std::{
    net::Ipv6Addr,
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use sysproxy::NetworkServiceMonitor;

static MONITOR: Mutex<Option<NetworkServiceMonitor>> = Mutex::new(None);

/// What the last generated config assumed.
static IPV6_ROUTABLE: AtomicBool = AtomicBool::new(true);

/// IPv6 addresses are assigned a few seconds after the IPv4 change that triggers the check.
const IPV6_CHECK_DELAYS: [Duration; 2] = [Duration::from_secs(3), Duration::from_secs(7)];

pub fn is_armed() -> bool {
    MONITOR.lock().is_some()
}

/// Subscribe to the primary IPv4 service on the main run loop. Armed on return, so a service
/// appearing from here on is never missed.
pub fn start() {
    match NetworkServiceMonitor::start(|| {
        AsyncHandler::spawn(reapply);
        AsyncHandler::spawn(recheck_ipv6);
    }) {
        Ok(monitor) => {
            *MONITOR.lock() = Some(monitor);
            logging!(
                debug,
                Type::Core,
                "network watch armed; the system proxy is re-applied on network changes"
            );
        }
        Err(error) => logging!(
            warn,
            Type::Core,
            "could not watch the network; the proxy is not re-applied on changes: {error}"
        ),
    }
}

/// Global unicast only: routers hand out private `fd00::/8` addresses without any IPv6 uplink.
const fn is_global_unicast(ip: Ipv6Addr) -> bool {
    ip.segments()[0] & 0xe000 == 0x2000
}

fn has_routable_ipv6() -> bool {
    match NetworkInterface::show() {
        Ok(interfaces) => interfaces
            .iter()
            .filter(|interface| !interface.name.starts_with("utun"))
            .flat_map(|interface| &interface.addr)
            .any(|addr| matches!(addr, Addr::V6(v6) if is_global_unicast(v6.ip))),
        Err(error) => {
            logging!(
                warn,
                Type::Core,
                "could not read interface addresses, keeping IPv6: {error}"
            );
            true
        }
    }
}

/// For config generation: remembers the answer so a later change is noticed.
pub fn ipv6_routable_for_config() -> bool {
    let routable = has_routable_ipv6();
    IPV6_ROUTABLE.store(routable, Ordering::Relaxed);
    routable
}

async fn recheck_ipv6() {
    for delay in IPV6_CHECK_DELAYS {
        tokio::time::sleep(delay).await;
        let _config_write = Config::lock_config_write().await;
        if !Config::verge().await.latest_arc().enable_tun_mode.unwrap_or_default()
            || has_routable_ipv6() == IPV6_ROUTABLE.load(Ordering::Relaxed)
        {
            continue;
        }
        logging!(
            info,
            Type::Core,
            "IPv6 availability changed with the network; reloading the config"
        );
        if let Err(error) = CoreManager::global().update_config_checked().await {
            logging!(warn, Type::Core, "failed to reload after an IPv6 change: {error:#}");
        }
    }
}

/// Does what switching Openn off and on does, without touching the settings. After a wake-up the
/// core can lose the network interface and refuse every connection until its tunnel is rebuilt,
/// and a reload alone keeps an unchanged tunnel.
pub async fn reconnect() {
    let _config_write = Config::lock_config_write().await;
    if !Config::verge().await.latest_arc().enable_tun_mode.unwrap_or_default() {
        return;
    }
    let set_tunnel = async |enable: bool| {
        handle::Handle::mihomo()
            .patch_base_config(&serde_json::json!({ "tun": { "enable": enable } }))
            .await
    };
    // The core may have closed the tunnel even when this reports a failure, so the reload that
    // opens it again runs either way.
    if let Err(error) = set_tunnel(false).await {
        logging!(warn, Type::Core, "failed to close the tunnel to reconnect: {error}");
    }
    if let Err(error) = CoreManager::global().update_config_checked().await {
        logging!(warn, Type::Core, "failed to reload to reconnect: {error:#}");
        if let Err(error) = set_tunnel(true).await {
            logging!(error, Type::Core, "failed to open the tunnel again: {error}");
        }
    }
}

async fn reapply() {
    // Config lock first, then lifecycle: the repo's order. Holding both also means the config
    // read below is committed state, not a patch that may still roll back.
    let _config_write = Config::lock_config_write().await;
    let manager = CoreManager::global();
    let _life = manager.lifecycle_lock.lock().await;
    // Checked under the locks: a task that queued behind a restart may be stale by now.
    if !Config::verge()
        .await
        .latest_arc()
        .enable_system_proxy
        .unwrap_or_default()
    {
        return;
    }
    if !proxy_control::has_network_service().await {
        logging!(
            debug,
            Type::Core,
            "network changed without a service to write the proxy on; waiting for the next change"
        );
        return;
    }
    if let Err(error) = manager.apply_proxy_after_start().await {
        logging!(
            warn,
            Type::Core,
            "failed to re-apply the system proxy after a network change: {error:#}"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::is_global_unicast;
    use std::net::Ipv6Addr;

    #[test]
    fn private_ipv6_addresses_do_not_count_as_routable() {
        assert!(!is_global_unicast(Ipv6Addr::new(0xfdab, 0x3d1a, 0, 0, 0, 0, 0, 1)));
        assert!(!is_global_unicast(Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 1)));
        assert!(is_global_unicast(Ipv6Addr::new(0x240e, 0x97d, 0, 0, 0, 0, 0, 1)));
    }
}
