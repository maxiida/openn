use crate::{
    config::{Config, PrfExtra, PrfItem, PrfOption, profiles::profiles_update_item_safe},
    core::{CoreManager, handle, validate::ValidationOutcome},
    utils::{
        help::{mask_err, mask_url},
        notification::{NotificationEvent, needs_system_notification, notify_event},
        window_manager::WindowManager,
    },
};
use anyhow::{Result, bail};
use clash_verge_logging::{Type, logging, logging_error};
use smartstring::alias::String;

async fn should_update_profile(uid: &String, ignore_auto_update: bool) -> Result<Option<(String, Option<PrfOption>)>> {
    let profiles = Config::profiles().await;
    let profiles = profiles.latest_arc();
    let item = profiles.get_item(uid)?;
    let is_remote = item.itype.as_ref().is_some_and(|s| s == "remote");

    if !is_remote {
        logging!(info, Type::Config, "[订阅更新] 不是远程订阅，跳过更新");
        Ok(None)
    } else if item.url.is_none() {
        logging!(warn, Type::Config, "[订阅更新] 缺少URL，无法更新");
        bail!("failed to get the profile item url");
    } else if !ignore_auto_update && !item.option.as_ref().and_then(|o| o.allow_auto_update).unwrap_or(true) {
        logging!(info, Type::Config, "[订阅更新] 禁止自动更新，跳过更新");
        Ok(None)
    } else {
        logging!(
            info,
            Type::Config,
            "[订阅更新] 远程订阅，URL: {}",
            mask_url(
                item.url
                    .as_ref()
                    .ok_or_else(|| anyhow::anyhow!("Profile URL is None"))?
            )
        );
        Ok(Some((
            item.url.clone().ok_or_else(|| anyhow::anyhow!("Profile URL is None"))?,
            item.option.clone(),
        )))
    }
}

#[tracing::instrument(skip_all, level = "info", fields(uid = %uid, strategy = tracing::field::Empty))]
async fn perform_profile_update(
    uid: &String,
    url: &String,
    opt: Option<&PrfOption>,
    option: Option<&PrfOption>,
    is_mannual_trigger: bool,
) -> Result<()> {
    let mut merged_opt = PrfOption::merge(opt, option);
    let profiles = Config::profiles().await;
    let profiles_arc = profiles.latest_arc();
    let profile_name = profiles_arc
        .get_item(uid)
        .ok()
        .and_then(|item| item.name.clone())
        .unwrap_or_else(|| String::from("UnKnown Profile"));

    match PrfItem::from_url(url, None, None, merged_opt.as_ref()).await {
        Ok(mut item) => {
            logging!(info, Type::Config, "[订阅更新] 更新订阅配置成功");
            profiles_update_item_safe(uid, &mut item).await?;
            return Ok(());
        }
        Err(err) => {
            logging!(
                warn,
                Type::Config,
                "[订阅更新] 直接更新失败: {}，尝试使用Clash代理更新",
                mask_err(&format!("{err:#}"))
            );
        }
    }

    merged_opt.get_or_insert_with(PrfOption::default).self_proxy = Some(true);
    merged_opt.get_or_insert_with(PrfOption::default).with_proxy = Some(false);

    match PrfItem::from_url(url, None, None, merged_opt.as_ref()).await {
        Ok(mut item) => {
            logging!(info, Type::Config, "[订阅更新] 使用 Clash代理 更新订阅配置成功");
            profiles_update_item_safe(uid, &mut item).await?;
            handle::Handle::notice_message("update_with_clash_proxy", profile_name);
            return Ok(());
        }
        Err(err) => {
            logging!(
                warn,
                Type::Config,
                "[订阅更新] Clash代理更新失败: {}，尝试使用系统代理更新",
                mask_err(&format!("{err:#}"))
            );
        }
    }

    merged_opt.get_or_insert_with(PrfOption::default).self_proxy = Some(false);
    merged_opt.get_or_insert_with(PrfOption::default).with_proxy = Some(true);

    let last_err = match PrfItem::from_url(url, None, None, merged_opt.as_ref()).await {
        Ok(mut item) => {
            logging!(info, Type::Config, "[订阅更新] 使用 系统代理 更新订阅配置成功");
            profiles_update_item_safe(uid, &mut item).await?;
            handle::Handle::notice_message("update_with_clash_proxy", profile_name);
            return Ok(());
        }
        Err(err) => {
            logging!(
                warn,
                Type::Config,
                "[订阅更新] 系统代理更新失败: {}，所有重试均已失败",
                mask_err(&format!("{err:#}"))
            );
            err
        }
    };

    let last_err = mask_err(&last_err.to_string());
    if is_mannual_trigger {
        handle::Handle::notice_message("update_failed_even_with_clash", format!("{profile_name} - {last_err}"));
    }
    bail!(last_err)
}

/// Below one part in this many left, traffic counts as low; the pages use the same share.
const LOW_TRAFFIC_SHARE: u64 = 10;

/// The used percentage when a refresh is the first to find traffic low in this traffic cycle.
/// Providers report no cycle, so usage going down marks a new one.
fn newly_low_traffic(before: Option<PrfExtra>, after: Option<PrfExtra>) -> Option<u64> {
    let used = |extra: PrfExtra| extra.upload.saturating_add(extra.download);
    let is_low =
        |extra: PrfExtra| extra.total > 0 && extra.total.saturating_sub(used(extra)) < extra.total / LOW_TRAFFIC_SHARE;

    let after = after.filter(|extra| is_low(*extra))?;
    if before.is_some_and(|before| is_low(before) && used(before) <= used(after)) {
        return None;
    }
    Some((u128::from(used(after)) * 100 / u128::from(after.total)).min(100) as u64)
}

async fn profile_extra(uid: &String) -> Option<PrfExtra> {
    let profiles = Config::profiles().await;
    profiles.latest_arc().get_item(uid).ok().and_then(|item| item.extra)
}

async fn warn_low_traffic(percent: u64) {
    let percent = percent.to_string();
    if needs_system_notification(WindowManager::get_main_window_state()) {
        notify_event(NotificationEvent::LowTraffic { percent: &percent }).await;
    } else {
        handle::Handle::notice_message("low_traffic", percent);
    }
}

#[tracing::instrument(skip_all, level = "info", fields(uid = %uid, manual = is_mannual_trigger))]
pub async fn update_profile(uid: &String, option: Option<&PrfOption>, is_mannual_trigger: bool) -> Result<()> {
    let url_opt = should_update_profile(uid, is_mannual_trigger).await?;

    let extra_before = profile_extra(uid).await;
    let profile_persisted = match url_opt {
        Some((url, opt)) => {
            perform_profile_update(uid, &url, opt.as_ref(), option, is_mannual_trigger).await?;
            true
        }
        None => false,
    };
    let profiles = Config::profiles().await;
    let is_current = profiles.latest_arc().current.as_ref() == Some(uid);
    if profile_persisted
        && is_current
        && let Some(percent) = newly_low_traffic(extra_before, profile_extra(uid).await)
    {
        warn_low_traffic(percent).await;
    }
    let should_refresh = is_current || (!profile_persisted && is_mannual_trigger);

    if should_refresh {
        logging!(debug, Type::Config, "[订阅更新] 更新内核配置");
        match CoreManager::global().update_config_with_force(is_mannual_trigger).await {
            Ok(outcome) if outcome.is_valid() => {
                logging_error!(Type::Config, Config::sync_dns_override().await);
                handle::Handle::refresh_clash();
            }
            Ok(outcome @ (ValidationOutcome::Skipped { .. } | ValidationOutcome::Busy)) if !is_mannual_trigger => {
                logging!(info, Type::Config, "[订阅更新] 本次配置刷新已跳过: {}", outcome);
            }
            result => {
                let message = match result {
                    Ok(outcome) => outcome.to_string(),
                    Err(err) => err.to_string(),
                };
                let message = mask_err(&message);
                let message = if profile_persisted {
                    format!("订阅已保存，但未能确认已应用到内核: {message}")
                } else {
                    message
                };
                logging!(error, Type::Config, "[订阅更新] 更新失败: {}", message);
                handle::Handle::notice_message("update_failed", &message);
                bail!(message);
            }
        }
    }

    Ok(())
}

/// 增强配置
pub async fn enhance_profiles() -> Result<ValidationOutcome> {
    let outcome = CoreManager::global().update_config_forced().await?;
    if outcome.is_valid() {
        logging_error!(Type::Config, Config::sync_dns_override().await);
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::{PrfExtra, newly_low_traffic};

    #[test]
    fn low_traffic_warns_once_per_cycle() {
        let used = |download| {
            Some(PrfExtra {
                upload: 0,
                download,
                total: 100,
                expire: 0,
            })
        };

        assert_eq!(newly_low_traffic(used(80), used(90)), None);
        assert_eq!(newly_low_traffic(used(90), used(92)), Some(92));
        assert_eq!(newly_low_traffic(used(92), used(97)), None);
        assert_eq!(newly_low_traffic(used(97), used(5)), None);
        assert_eq!(newly_low_traffic(used(97), used(93)), Some(93));
        assert_eq!(newly_low_traffic(used(80), used(120)), Some(100));
        assert_eq!(newly_low_traffic(used(80), None), None);
    }
}
