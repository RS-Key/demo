// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

// Apply the saved theme before the stylesheet loads to avoid a flash on reload.
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
const themeKey = 'rskey-landing.theme'
const root = document.documentElement
let preference

try {
  preference = localStorage.getItem(themeKey)
} catch {
  // Storage may be disabled. The toggle still works for this page.
}

function applyTheme() {
  const dark = preference ? preference === 'dark' : systemTheme.matches
  root.dataset.theme = dark ? 'dark' : 'light'
  const toggle = document.querySelector('.theme-toggle')
  if (toggle) {
    toggle.title = dark ? 'Switch to light theme' : 'Switch to dark theme'
    toggle.setAttribute('aria-label', toggle.title)
  }
}

applyTheme()
systemTheme.addEventListener('change', applyTheme)
document.addEventListener('DOMContentLoaded', () => {
  const toggle = document.querySelector('.theme-toggle')
  toggle.addEventListener('click', () => {
    preference = (preference ?? root.dataset.theme) === 'dark' ? 'light' : 'dark'
    if (document.startViewTransition && matchMedia('(prefers-reduced-motion: no-preference)').matches) {
      const box = toggle.getBoundingClientRect()
      root.style.setProperty('--theme-origin', `${box.left + box.width / 2}px ${box.top + box.height / 2}px`)
      document.startViewTransition(applyTheme)
    } else {
      applyTheme()
    }
    try {
      localStorage.setItem(themeKey, preference)
    } catch {
      // Keep the in-memory preference.
    }
  })
  applyTheme()
  toggle.hidden = false
})
