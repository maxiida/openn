;(function () {
  if (typeof window.AbortSignal.timeout === 'function') {
    return
  }

  window.AbortSignal.timeout = function (milliseconds) {
    const controller = new AbortController()
    setTimeout(function () {
      controller.abort()
    }, milliseconds)
    return controller.signal
  }
})()
