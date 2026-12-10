import icon from '@root/src-tauri/icons/dock/plain.png'

interface AboutInfo {
  language: string
  version: string
  date: string
  support: string
}

// Set by the window's initialization script, before this page runs.
const info = (window as unknown as { __OPENN_ABOUT__?: AboutInfo })
  .__OPENN_ABOUT__

const setText = (id: string, text: string) => {
  const element = document.getElementById(id)
  if (element) element.textContent = text
}

document.getElementById('icon')?.setAttribute('src', icon)
if (info) {
  document.documentElement.lang = info.language
  setText('version', info.version)
  setText('support', info.support)
  const date = new Date(info.date)
  if (!Number.isNaN(date.getTime())) {
    setText(
      'date',
      new Intl.DateTimeFormat(info.language, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(date),
    )
  }
}
