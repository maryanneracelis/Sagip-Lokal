const desktop = document.querySelector('#desktop')
const dialog = document.querySelector('#overlay')
const templates = new Map()
const loading = new Map()
const sections = {'Dashboard':[13943,14429],'Dispatchers':[13076,14699],'Requests':[13140,14860],'Resident Accounts':[13543,14928],'Activity Log':[13208,14987],'Settings':[13349,15127]}
const tanodViews = [20001, 20002]
const directoryPageSize = 8
let tanodRosterPollTimer
sections.Tanods = tanodViews
const staffGenderOptions = ['Female', 'Male', 'Non-binary', 'Prefer not to say']
let current
let revision = 0
let overlayRevision = 0
let overlayId
let opener
let draft = {}
const dispatcherPhotoVersions = new Map()
const dispatcherPhotoPlaceholder = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/user-circle-fill.svg'

function dispatcherPhotoUrl(id) {
  const path = '/dispatchers/' + encodeURIComponent(id) + '/photo'
  const version = dispatcherPhotoVersions.get(id)
  return path + (version ? '?v=' + version : '')
}

function dispatcherAvatar(id) {
  const avatar = document.createElement('span')
  avatar.className = 'dispatcher-presence-avatar'
  avatar.setAttribute('aria-hidden', 'true')
  const image = document.createElement('img')
  image.alt = ''
  if (id) image.addEventListener('error', () => {
    if (image.src !== dispatcherPhotoPlaceholder) image.src = dispatcherPhotoPlaceholder
  })
  image.src = id ? adminApi + dispatcherPhotoUrl(id) : dispatcherPhotoPlaceholder
  avatar.append(image)
  return avatar
}

function residentAvatar(id, hasPhoto, photoUpdatedAt) {
  const avatar = dispatcherAvatar()
  const image = avatar.querySelector('img')
  image.onerror = () => {
    image.onerror = null
    image.src = dispatcherPhotoPlaceholder
  }
  image.src = id && hasPhoto
    ? adminApi + '/residents/' + encodeURIComponent(id) + '/photo?v=' + encodeURIComponent(photoUpdatedAt || '')
    : dispatcherPhotoPlaceholder
  return avatar
}

function tanodDisplayId(id) {
  return 'SL-T-' + String(id).padStart(4, '0')
}

function normalizeTanodStatus(status) {
  if (status === 'On-Patrol') return 'Unavailable'
  if (status === 'Off-Duty') return 'Off-duty'
  return status
}

function normalizeTanodRecord(tanod) {
  return { ...tanod, status: normalizeTanodStatus(tanod.status) }
}

function birthdayISO(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) return value.toISOString().slice(0, 10)
  const raw = String(value || '').trim()
  let date = ''
  if (/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(raw)) date = raw.slice(0, 10)
  else {
    const match = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})$/)
    if (match) date = `${match[3]}-${match[1]}-${match[2]}`
  }
  if (!date) return ''
  const parsed = new Date(`${date}T00:00:00Z`)
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === date ? date : ''
}

function birthdayDisplay(value) {
  const date = birthdayISO(value)
  if (!date) return ''
  const [year, month, day] = date.split('-')
  return `${month}/${day}/${year}`
}

function formatBirthdayDigits(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 8)
  if (digits.length <= 2) return digits
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`
}

function localTodayISO() {
  const today = new Date()
  const pad = value => String(value).padStart(2, '0')
  return `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
}

function latestBirthdayForAge(minAge) {
  const latest = new Date()
  latest.setHours(0, 0, 0, 0)
  latest.setFullYear(latest.getFullYear() - minAge)
  const pad = value => String(value).padStart(2, '0')
  return `${latest.getFullYear()}-${pad(latest.getMonth() + 1)}-${pad(latest.getDate())}`
}

function ageFromBirthday(birthday) {
  const date = birthdayISO(birthday)
  if (!date) return null
  const [year, month, day] = date.split('-').map(Number)
  const now = new Date()
  let age = now.getFullYear() - year
  if (now.getMonth() + 1 < month || (now.getMonth() + 1 === month && now.getDate() < day)) age--
  return age >= 0 ? age : null
}

function birthdayLabel(birthday) {
  const date = birthdayISO(birthday)
  if (!date) return 'Not provided'
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day).toLocaleDateString('en-PH', {
    year: 'numeric', month: 'long', day: 'numeric'
  })
}

function appendDemographicDetails(host, profile) {
  host.querySelector('.staff-demographic-details')?.remove()
  const details = document.createElement('dl')
  details.className = 'staff-demographic-details'
  const rows = [
    ['Gender', profile?.gender || 'Not specified'],
    ['Birthday', birthdayLabel(profile?.birthday)],
    ['Age', ageFromBirthday(profile?.birthday) === null ? '—' : ageFromBirthday(profile.birthday) + ' years old']
  ]
  for (const [label, value] of rows) {
    const term = document.createElement('dt')
    const detail = document.createElement('dd')
    term.textContent = label
    detail.textContent = value
    details.append(term, detail)
  }
  host.append(details)
  return details
}

function attachBirthdayPicker(input, minAge = 18) {
  input.type = 'text'
  input.placeholder = 'MM/DD/YYYY'
  input.setAttribute('aria-haspopup', 'dialog')
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      popover.hidden ? open() : close()
    } else if (!event.ctrlKey && !event.metaKey && !event.altKey && event.key.length === 1 && !/\d/.test(event.key)) {
      event.preventDefault()
    }
  })
  const wrap = document.createElement('div')
  wrap.className = 'staff-date-picker'
  input.parentNode.insertBefore(wrap, input)
  wrap.append(input)
  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'staff-date-picker-trigger'
  trigger.setAttribute('aria-label', 'Choose birthday')
  trigger.innerHTML = '<img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/calendar-blank-fill.svg">'
  wrap.append(trigger)

  const popover = document.createElement('div')
  popover.className = 'staff-date-picker-popover'
  popover.hidden = true
  popover.setAttribute('role', 'dialog')
  popover.setAttribute('aria-label', 'Choose birthday')
  const month = document.createElement('select')
  month.setAttribute('aria-label', 'Month')
  for (let index = 0; index < 12; index++) {
    const option = document.createElement('option')
    option.value = String(index)
    option.textContent = new Date(2020, index, 1).toLocaleString('en', { month: 'long' })
    month.append(option)
  }
  const year = document.createElement('select')
  year.setAttribute('aria-label', 'Year')
  const currentYear = new Date().getFullYear()
  const maxDate = minAge ? latestBirthdayForAge(minAge) : localTodayISO()
  const maxAllowedYear = Number(maxDate.slice(0, 4))
  const initialBirthdayYear = Number(birthdayISO(input.value).slice(0, 4)) || maxAllowedYear
  for (let value = Math.max(maxAllowedYear, initialBirthdayYear); value >= currentYear - 110; value--) {
    const option = document.createElement('option')
    option.value = String(value)
    option.textContent = String(value)
    year.append(option)
  }
  const controls = document.createElement('div')
  controls.className = 'staff-date-picker-controls'
  controls.append(month, year)
  const weekdays = document.createElement('div')
  weekdays.className = 'staff-date-picker-weekdays'
  for (const day of ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']) {
    const label = document.createElement('span')
    label.textContent = day
    weekdays.append(label)
  }
  const days = document.createElement('div')
  days.className = 'staff-date-picker-days'
  const actions = document.createElement('div')
  actions.className = 'staff-date-picker-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  const confirm = document.createElement('button')
  confirm.type = 'button'
  confirm.textContent = 'Confirm'
  actions.append(cancel, confirm)
  popover.append(controls, weekdays, days, actions)
  wrap.append(popover)

  let selected = input.value || ''
  let draft = selected
  function drawDays() {
    const y = Number(year.value)
    const m = Number(month.value)
    days.replaceChildren()
    const firstDay = new Date(y, m, 1).getDay()
    const count = new Date(y, m + 1, 0).getDate()
    for (let index = 0; index < firstDay; index++) {
      const spacer = document.createElement('span')
      spacer.setAttribute('aria-hidden', 'true')
      days.append(spacer)
    }
    for (let date = 1; date <= count; date++) {
      const button = document.createElement('button')
      button.type = 'button'
      button.textContent = String(date)
      const value = `${y}-${String(m + 1).padStart(2, '0')}-${String(date).padStart(2, '0')}`
      button.disabled = value > maxDate
      if (value === draft) button.classList.add('is-selected')
      if (value === localTodayISO()) button.classList.add('is-today')
      button.setAttribute('aria-pressed', String(value === draft))
      button.onclick = () => { draft = value; drawDays() }
      days.append(button)
    }
  }
  function validateAge() {
    const date = birthdayISO(input.value)
    const age = date ? ageFromBirthday(date) : null
    input.setCustomValidity(!input.value ? '' : !date
      ? 'Enter a valid birthday as MM/DD/YYYY.'
      : age === null || age < minAge ? `Staff must be at least ${minAge} years old.` : '')
  }
  input.addEventListener('input', () => {
    const formatted = formatBirthdayDigits(input.value)
    if (input.value !== formatted) input.value = formatted
    validateAge()
  })
  function open() {
    selected = birthdayISO(input.value)
    draft = selected
    const initial = selected || maxDate
    const [y, m] = initial.split('-').map(Number)
    year.value = String(y)
    month.value = String(m - 1)
    drawDays()
    const floatingForDispatcher = Boolean(input.closest('.dispatcher-inline-edit-form'))
    if (floatingForDispatcher && popover.parentElement !== dialog) dialog.append(popover)
    popover.hidden = false
    const positionPopover = () => {
      const fieldRect = wrap.getBoundingClientRect()
      const calendarRect = popover.getBoundingClientRect()
      const calendarHeight = calendarRect.height
      const calendarWidth = calendarRect.width
      const spaceBelow = window.innerHeight - fieldRect.bottom
      const spaceAbove = fieldRect.top
      const above = spaceBelow < calendarHeight + 12 && spaceAbove > spaceBelow
      popover.classList.toggle('is-above', above)
      if (floatingForDispatcher) {
        const left = Math.max(8, Math.min(fieldRect.right - calendarWidth, window.innerWidth - calendarWidth - 8))
        const top = above
          ? Math.max(8, fieldRect.top - calendarHeight - 8)
          : Math.min(window.innerHeight - calendarHeight - 8, fieldRect.bottom + 8)
        popover.style.left = `${left}px`
        popover.style.top = `${top}px`
      }
    }
    if (floatingForDispatcher) {
      popover.classList.add('is-floating')
      positionPopover()
      window.addEventListener('resize', positionPopover)
      dialog.addEventListener('scroll', positionPopover, true)
      popover._positionForDispatcher = positionPopover
    } else {
      popover.classList.remove('is-floating')
      popover.style.removeProperty('left')
      popover.style.removeProperty('top')
      positionPopover()
    }
    trigger.setAttribute('aria-expanded', 'true')
  }
  function close() {
    popover.hidden = true
    if (popover._positionForDispatcher) {
      window.removeEventListener('resize', popover._positionForDispatcher)
      dialog.removeEventListener('scroll', popover._positionForDispatcher, true)
      delete popover._positionForDispatcher
    }
    trigger.setAttribute('aria-expanded', 'false')
  }
  trigger.setAttribute('aria-expanded', 'false')
  const togglePicker = () => popover.hidden ? open() : close()
  trigger.addEventListener('click', event => {
    event.preventDefault()
    event.stopPropagation()
    togglePicker()
  })
  input.addEventListener('click', event => {
    event.stopPropagation()
    if (popover.hidden) open()
  })
  popover.addEventListener('click', event => event.stopPropagation())
  month.onchange = drawDays
  year.onchange = drawDays
  cancel.onclick = close
  input.addEventListener('input', validateAge)
  validateAge()
  confirm.onclick = () => {
    if (!draft) return
    input.value = birthdayDisplay(draft)
    validateAge()
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    close()
  }
}

function createDemographicFields(profile = {}, required = false, minAge = 18) {
  const group = document.createElement('div')
  group.className = 'staff-demographic-fields'
  const genderLabel = document.createElement('label')
  genderLabel.textContent = 'Gender'
  const gender = document.createElement('select')
  gender.name = 'gender'
  gender.required = required
  const placeholder = document.createElement('option')
  placeholder.value = ''
  placeholder.textContent = 'Select gender'
  gender.append(placeholder)
  for (const value of staffGenderOptions) {
    const option = document.createElement('option')
    option.value = value
    option.textContent = value
    gender.append(option)
  }
  gender.value = profile.gender || ''
  genderLabel.append(gender)

  const birthdayLabelElement = document.createElement('div')
  birthdayLabelElement.className = 'staff-birthday-field'
  const birthdayCaption = document.createElement('span')
  birthdayCaption.textContent = 'Birthday'
  const birthday = document.createElement('input')
  birthday.name = 'birthday'
  birthday.setAttribute('aria-label', 'Birthday')
  birthday.required = required
  birthday.value = birthdayDisplay(profile.birthday)
  birthdayLabelElement.append(birthdayCaption, birthday)
  attachBirthdayPicker(birthday, minAge)
  group.append(genderLabel, birthdayLabelElement)
  return group
}

function createTanodContactField(value = '') {
  const label = document.createElement('label')
  label.textContent = 'Contact number'
  const input = document.createElement('input')
  input.type = 'tel'
  input.name = 'contact'
  input.inputMode = 'numeric'
  input.autocomplete = 'tel-national'
  input.maxLength = 11
  input.pattern = '09[0-9]{9}'
  input.placeholder = '09XXXXXXXXX'
  input.title = 'Enter an 11-digit Philippine mobile number starting with 09.'
  input.value = String(value || '')
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '').slice(0, 11)
    input.setCustomValidity(input.value && !/^09\d{9}$/.test(input.value)
      ? 'Enter an 11-digit Philippine mobile number starting with 09.' : '')
  })
  label.append(input)
  return label
}

function tanodAvatar(tanod) {
  const avatar = document.createElement('span')
  avatar.className = 'dispatcher-presence-avatar'
  avatar.setAttribute('aria-hidden', 'true')
  const image = document.createElement('img')
  image.alt = ''
  image.addEventListener('error', () => {
    if (image.src !== dispatcherPhotoPlaceholder) image.src = dispatcherPhotoPlaceholder
  })
  const photoPath = tanod?.has_photo
    ? adminApi + '/tanods/' + encodeURIComponent(tanod.id) + '/photo'
    : dispatcherPhotoPlaceholder
  image.src = tanod?.photoVersion ? photoPath + '?v=' + tanod.photoVersion : photoPath
  avatar.append(image)
  return avatar
}

function addDispatcherPhotoPicker() {
  const field = dialog.querySelector('[data-name="Field · Full name"]')
  if (!field) return
  field.parentElement.classList.add('dispatcher-photo-form')
  dialog.style.height = 'auto'
  const picker = document.createElement('label')
  picker.className = 'dispatcher-photo-picker'
  const avatar = dispatcherAvatar(draft.id)
  const image = avatar.firstElementChild
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/png,image/jpeg,image/webp'
  const label = document.createElement('span')
  label.textContent = 'Profile photo'
  picker.append(avatar, label, input)
  field.before(picker)
  let preview
  input.onchange = () => {
    const file = input.files[0]
    if (!file) return
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) {
      input.value = ''
      showAuthMessage(dialog, 'Choose a JPG, PNG, or WebP image up to 5 MB.')
      return
    }
    if (preview) URL.revokeObjectURL(preview)
    draft.profilePhoto = file
    preview = URL.createObjectURL(file)
    image.src = preview
  }
  if (draft.profilePhoto) {
    preview = URL.createObjectURL(draft.profilePhoto)
    image.src = preview
  }
  const cleanup = new MutationObserver(() => {
    if (picker.isConnected && dialog.open) return
    cleanup.disconnect()
    if (preview) URL.revokeObjectURL(preview)
  })
  cleanup.observe(dialog, { childList: true, attributes: true, attributeFilter: ['open'] })
}

function addDispatcherDemographicFields(profile = draft, required = false) {
  const emailField = dialog.querySelector('[data-name="Field · Official email"]')
  if (!emailField || dialog.querySelector('.staff-demographic-fields')) return
  const group = createDemographicFields({
    gender: profile.Gender ?? profile.gender,
    birthday: profile.Birthday ?? profile.birthday
  }, required)
  group.classList.add('dispatcher-demographic-fields')
  const gender = group.querySelector('[name="gender"]')
  const birthday = group.querySelector('[name="birthday"]')
  gender.dataset.field = 'Gender'
  birthday.dataset.field = 'Birthday'
  gender.addEventListener('change', () => { draft.Gender = gender.value })
  birthday.addEventListener('input', () => { draft.Birthday = birthday.value })
  emailField.after(group)
}

async function saveDispatcherPhoto(id) {
  const photo = draft.profilePhoto
  if (!photo) return
  try {
    const response = await adminRequest(dispatcherPhotoUrl(id), {
      method: 'PUT',
      headers: { 'Content-Type': photo.type },
      body: photo
    })
    if (!response.ok) throw new Error('Photo upload failed')
    delete draft.profilePhoto
    dispatcherPhotoVersions.set(id, Date.now())
    renderDispatcherPresence()
  } catch {
    showAuthMessage(desktop, 'The account was saved, but the photo upload failed. Open Edit Profile to try again.')
  }
}
let selectedDispatcher
const dispatchers = []
let adminProfile
const adminDisplayName = () => adminProfile?.name?.trim().split(/\s+/).slice(0, 2).join(' ') || ''
let preferences = {}
let savedPreferences = {}
let savingPreferences = false
let pendingSettingsConfirmation
let notificationFeed = null
let checkingNotifications = false
let adminDirectoryPendingOpen = false
const filterValues = new Map()
const light = () => views[current]?.includes('light')
const actionMenuView = /^(?:dispatcher-row-actions-overlay-menu|more-dispatcher-actions-overlay|resident-account-actions-overlay(?:-menu)?|deactivated-resident-actions-overlay|(?:dispatcher-account|resident-account|deactivated-resident)-access-controls-overlay)(?:-dark|-16836)?$/
const adminApi = ['localhost', '127.0.0.1'].includes(location.hostname)
  ? `http://${location.hostname}:4000/api/admin`
  : '/api/admin'
const recoveryScreens = new Set([13639, 13657, 13680, 13705, 17467])
let signingIn = false
let creatingDispatcher = false
let updatingDispatcher = false
let dispatcherManaging = false
let dispatcherFilter = 'All'
let dispatcherPage = 1

const pendingLoads = new Map()

async function withLoading(root, work) {
  pendingLoads.set(root, (pendingLoads.get(root) || 0) + 1)
  root.setAttribute('aria-busy', 'true')
  try {
    return await work()
  } finally {
    const remaining = pendingLoads.get(root) - 1
    if (remaining) pendingLoads.set(root, remaining)
    else {
      pendingLoads.delete(root)
      root.removeAttribute('aria-busy')
    }
  }
}

function adminRequest(path, options) {
  return withLoading(dialog.open ? dialog : desktop, () =>
    fetch(adminApi + path, {
      credentials: 'include',
      signal: AbortSignal.timeout(30000),
      ...options
    })
  )
}

function emptyState(title, detail, tag = 'span') {
  const state = document.createElement(tag)
  state.className = 'admin-empty-state'
  const illustration = document.createElement('img')
  illustration.src = 'assets/empty-image.png'
  illustration.alt = ''
  const label = document.createElement('strong')
  label.textContent = title
  const subtitle = document.createElement('small')
  subtitle.textContent = detail
  state.append(illustration, label, subtitle)
  return state
}

function statusBanner(kind, title, detail, dismiss) {
  const banner = document.createElement('div')
  banner.className = 'admin-status-banner'
  banner.dataset.kind = kind
  const icon = document.createElement('img')
  icon.alt = ''
  const symbol = { success: 'check', error: 'x', info: 'info', alert: 'warning-circle' }[kind]
  icon.src = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/' + symbol + '-bold.svg'
  const strip = document.createElement('span')
  strip.className = 'status-banner-icon'
  strip.append(icon)
  const copy = document.createElement('div')
  const heading = document.createElement('strong')
  heading.textContent = title
  copy.append(heading)
  if (detail) {
    const description = document.createElement('p')
    description.textContent = detail
    copy.append(description)
  }
  const close = document.createElement('button')
  close.type = 'button'
  close.setAttribute('aria-label', 'Dismiss message')
  close.textContent = '×'
  const timer = setTimeout(hide, 5000)
  function hide() {
    clearTimeout(timer)
    if (!banner.isConnected || banner.classList.contains('is-dismissing')) return
    banner.classList.add('is-dismissing')
    setTimeout(() => {
      if (!banner.isConnected) return
      if (dismiss) dismiss()
      else banner.remove()
    }, 220)
  }
  close.onclick = hide
  banner.append(strip, copy, close)
  return banner
}

function showAuthMessage(root, message) {
  root.querySelector('.admin-auth-message')?.remove()
  if (!message) return
  const alert = statusBanner('error', message)
  alert.classList.add('admin-auth-message')
  alert.setAttribute('role', 'alert')
  root.append(alert)
}

function showStatusDialog(kind, title, detail) {
  const inDispatcherPanel = dialog.querySelector('.dispatcher-profile-panel') ||
    (dialog.open && opener?.matches('.dispatcher-record') &&
      /^(?:account-(?:flagged|access-)|dispatcher-changes-saved)/.test(views[overlayId]))
  dialog.classList.remove('centered-feedback', 'frame-feedback', 'viewport-filter-menu', 'anchored-action-menu')
  Object.assign(dialog.style, { width: '420px', height: 'auto', inset: '', margin: '' })
  if (kind === 'success') {
    const card = document.createElement('div')
    card.className = 'dispatcher-activity-card admin-success-card'
    card.setAttribute('role', 'status')
    const heading = document.createElement('h2')
    heading.textContent = title
    card.append(heading)
    if (detail) {
      const description = document.createElement('p')
      description.textContent = detail
      card.append(description)
    }
    const done = document.createElement('button')
    done.type = 'button'
    done.textContent = 'Done'
    done.onclick = () => dialog.close()
    card.append(done)
    if (inDispatcherPanel) {
      card.classList.add('dispatcher-inline-success')
      const badge = document.createElement('span')
      badge.className = 'dispatcher-inline-success-check'
      badge.setAttribute('aria-hidden', 'true')
      const check = document.createElement('img')
      check.alt = ''
      check.src = 'assets/055c253d-e613-4ff0-a5c9-759ebf3d1e09.png'
      badge.append(check)
      card.prepend(badge)
    }
    else styleConfirmation(card, 'success')
    dialog.replaceChildren(card)
    if (inDispatcherPanel) wrapDispatcherPanelAction()
    done.focus()
    return
  }
  const banner = statusBanner(kind, title, detail, () => dialog.close())
  banner.setAttribute('role', 'status')
  dialog.replaceChildren(banner)
  banner.querySelector('button').focus()
}

async function signInAdmin() {
  if (signingIn) return
  const idField = desktop.querySelector('[aria-label="Admin ID"]')
  const passwordField = desktop.querySelector('[aria-label="Password"]')
  const adminId = idField.value.trim().toUpperCase()
  if (!adminId || !passwordField.value) {
    showAuthMessage(desktop, 'Enter your Admin ID and password.')
    return
  }
  const rememberMe = Boolean(desktop.querySelector('input[type=checkbox]')?.checked)
  const screenRevision = revision
  signingIn = true
  showAuthMessage(desktop, '')
  try {
    const response = await adminRequest('/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminId, password: passwordField.value, rememberMe })
    })
    if (screenRevision !== revision) return
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      showAuthMessage(desktop, error.message || 'Login is temporarily unavailable.')
      return
    }
    if (rememberMe) localStorage.setItem('sagip-remembered-id', adminId)
    else localStorage.removeItem('sagip-remembered-id')
    passwordField.value = ''
    navigate(13943)
  } catch {
    if (screenRevision === revision) showAuthMessage(desktop, connectionMessage())
  } finally {
    signingIn = false
  }
}
function connectionMessage() {
  return navigator.onLine ? 'Cannot reach the server. Check that the backend is running and try again.' : 'No internet connection.'
}
function registerView(id, markup) { templates.set(Number(id), markup) }
function loadView(id) {
  if (tanodViews.includes(id)) return loadView(sections.Dispatchers[tanodViews.indexOf(id)])
  if (templates.has(id)) return Promise.resolve()
  if (!loading.has(id)) loading.set(id, withLoading(dialog.open ? dialog : desktop, () => new Promise((resolve,reject)=>{
    const script = document.createElement('script')
    script.src = 'views/' + views[id] + '.js'
    script.onload = resolve
    script.onerror = () => {
      loading.delete(id)
      script.remove()
      reject(new Error('Could not load the screen.'))
    }
    document.head.append(script)
  })))
  return loading.get(id)
}
let viewportScale = 1
function resize() {
  const { clientWidth: width, clientHeight: height } = document.documentElement
  desktop.classList.toggle('wide-admin-viewport', width >= 1000 && width / height >= 1.6)
  const frameWidth = desktop.offsetWidth
  const frameHeight = desktop.offsetHeight
  if (!width || !height || !frameWidth || !frameHeight) return
  const wide = desktop.classList.contains('wide-admin-viewport')
  const gutter = wide ? 8 : 0
  const scale = Math.min((width - gutter * 2) / frameWidth, height / frameHeight)
  viewportScale = scale
  desktop.style.transform = 'scale(' + scale + ')'
  desktop.style.marginLeft = Math.max(0, (width - frameWidth * scale) / 2) + 'px'
  desktop.style.marginTop = Math.max(0, (height - frameHeight * scale) / 2) + 'px'
  const dialogScale = Math.min(width / 1440, height / 1024)
  dialog.style.zoom = dialogScale
  dialog.style.setProperty('--dialog-center-x', width / (2 * dialogScale) + 'px')
  dialog.style.setProperty('--dialog-center-y', height / (2 * dialogScale) + 'px')
  alignDispatcherColumns()
  document.querySelector('#admin-notification-panel:popover-open')?.dispatchEvent(new Event('resizeanchor'))
  if (!dialog.open) return
  if (dialog.classList.contains('centered-feedback')) positionFeedbackDialog()
  else if (dialog.classList.contains('anchored-action-menu')) positionActionMenu()
  else if (dialog.classList.contains('viewport-filter-menu')) positionFilterMenu()
}
function positionFilterMenu() {
  if (!opener?.isConnected) return
  const bounds = opener.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  const scale = viewportScale
  const left = Math.max(0, Math.min(bounds.left, clientWidth - dialog.offsetWidth * scale))
  const top = Math.max(0, Math.min(bounds.bottom, clientHeight - dialog.offsetHeight * scale))
  dialog.style.margin = '0'
  dialog.style.inset = `${top / scale}px auto auto ${left / scale}px`
}
function positionActionMenu() {
  if (!opener?.isConnected) return
  const bounds = opener.getBoundingClientRect()
  const scale = Number(dialog.style.zoom) || 1
  const width = dialog.offsetWidth
  const height = dialog.offsetHeight
  const margin = 8
  const leftOfButton = bounds.left - width * scale
  const rightOfButton = bounds.right
  const preferredLeft = leftOfButton >= margin ? leftOfButton : rightOfButton
  const left = Math.max(margin, Math.min(preferredLeft, innerWidth - width * scale - margin))
  const top = Math.max(margin, Math.min(bounds.top, innerHeight - height * scale - margin))
  dialog.style.margin = '0'
  dialog.style.inset = `${top / scale}px auto auto ${left / scale}px`
}
function positionFeedbackDialog() {
  if (!dialog.classList.contains('centered-feedback')) return
  const bounds = desktop.getBoundingClientRect()
  const scale = Number(dialog.style.zoom) || 1
  const [width, height] = frameSizes[overlayId]
  const left = (bounds.left + (bounds.width - width * scale) / 2) / scale
  const top = (bounds.top + (bounds.height - height * scale) / 2) / scale
  dialog.style.margin = '0'
  dialog.style.inset = `${top}px auto auto ${left}px`
}
function settingsChanged() {
  return sections.Settings.includes(current) && [...desktop.querySelectorAll('[data-name^="Notification · "]')]
    .some(({ dataset: { name } }) => (preferences[name] !== false) !== (savedPreferences[name] !== false))
}

async function saveAdminPreferences() {
  if (savingPreferences) return false
  savingPreferences = true
  try {
    const values = Object.fromEntries([...desktop.querySelectorAll('[data-name^="Notification · "]')]
      .map(row => [row.dataset.name, preferences[row.dataset.name] !== false]))
    const response = await adminRequest('/preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values)
    })
    if (!response.ok) throw new Error('Preferences unavailable')
    savedPreferences = values
    return true
  } catch {
    showAuthMessage(dialog.open ? dialog : desktop, 'Could not save notification preferences. Please try again.')
    return false
  } finally {
    savingPreferences = false
  }
}

function confirmSettingsExit() {
  if (savingPreferences || pendingSettingsConfirmation) return false
  if (!settingsChanged()) return true
  overlayRevision++
  dialog.classList.remove('anchored-action-menu', 'centered-feedback', 'frame-feedback', 'viewport-filter-menu')
  Object.assign(dialog.style, { width: '500px', height: 'auto', inset: '', margin: '' })
  const card = document.createElement('div')
  card.className = 'dispatcher-activity-card settings-exit-card'
  card.classList.toggle('light', light())
  card.innerHTML = `
    <button type="button" class="settings-exit-close" data-choice="cancel" aria-label="Cancel" autofocus>×</button>
    <span class="settings-exit-icon" aria-hidden="true">
      <img src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/warning-circle-fill.svg" alt="">
    </span>
    <h2>Save your changes?</h2>
    <p>You have unsaved notification settings.</p>
    <div class="settings-exit-actions">
      <button type="button" data-choice="discard">Discard</button>
      <button type="button" data-choice="save">Save changes</button>
    </div>`
  dialog.replaceChildren(card)
  if (!dialog.open) dialog.showModal()
  card.querySelector('[data-choice="cancel"]').focus()
  return new Promise(resolve => {
    pendingSettingsConfirmation = true
    let proceed = false
    dialog.addEventListener('close', () => {
      pendingSettingsConfirmation = false
      resolve(proceed)
    }, { once: true })
    card.onclick = async event => {
      const choice = event.target.dataset.choice
      if (!choice || savingPreferences) return
      if (choice === 'save' && !await saveAdminPreferences()) return
      if (!dialog.open || !card.isConnected) return
      if (choice === 'discard') {
        preferences = { ...savedPreferences }
        for (const row of desktop.querySelectorAll('[data-name^="Notification · "]')) {
          const button = row.querySelector('button')
          if (!button) continue
          const enabled = preferences[row.dataset.name] !== false
          button.setAttribute('aria-checked', String(enabled))
          button.querySelector('p').textContent = enabled ? 'ON' : 'OFF'
        }
      }
      proceed = choice !== 'cancel'
      dialog.close()
    }
  })
}

const successCheckMarkup = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#197344" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m7.5 12 3 3 6-6"/></svg>'

function styleConfirmation(card, tone = 'warning') {
  card.classList.add('admin-confirmation-card')
  card.classList.toggle('light', light())
  const close = document.createElement('button')
  close.type = 'button'
  close.className = 'settings-exit-close'
  close.setAttribute('aria-label', 'Cancel')
  close.textContent = '×'
  close.onclick = () => dialog.close()
  const badge = document.createElement('span')
  badge.className = 'settings-exit-icon'
  tone = tone === false ? 'neutral' : tone === true ? 'warning' : tone
  badge.classList.add(tone)
  badge.setAttribute('aria-hidden', 'true')
  const icon = document.createElement('img')
  icon.alt = ''
  const existingCheck = card.querySelector('[data-name="Success-check"]')
  if (tone === 'success' && existingCheck) {
    existingCheck.remove()
    badge.innerHTML = successCheckMarkup
  } else {
    const symbol = { warning: 'warning-circle', neutral: 'question', success: 'check-circle' }[tone]
    icon.src = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/' + symbol + '-fill.svg'
    badge.append(icon)
  }
  card.prepend(close, badge)
}

async function navigate(id) {
  if (id === current || !await confirmSettingsExit()) return
  if (!desktop.querySelector('[data-name="Dispatcher directory"]') || !/dispatcher/.test(views[id])) {
    dispatcherFilter = 'All'
    dispatcherPage = 1
  }
  overlayRevision++
  dialog.close()
  if (id !== current) location.hash = views[id]
}
async function navigateWithLoading(id) {
  if (current === id || desktop.inert) return
  dialog.close()
  const stamp = revision
  desktop.inert = true
  try {
    await withLoading(desktop, () =>
      Promise.all([loadView(id), new Promise(resolve => setTimeout(resolve, 800))])
    )
    if (revision === stamp) navigate(id)
  } catch {
    if (revision === stamp) showAuthMessage(desktop, 'Could not load the screen. Try again.')
  } finally { desktop.inert = false }
}
function makeInput(host, type, label) {
  const wrapper = document.createElement('label')
  wrapper.className = host.className
  if (type === 'search' && host.querySelector('[data-name="Search icon"]')) {
    wrapper.classList.add('admin-search-field')
  }
  wrapper.style.color = getComputedStyle(host.querySelector('p') || host).color
  wrapper.style.fontSize = '18px'
  const input = document.createElement('input')
  input.className = 'editor'
  input.type = type
  input.placeholder = label
  input.setAttribute('aria-label',label)
  if (label === 'Code digit') { input.maxLength = 1; input.inputMode = 'numeric' }
  host.querySelectorAll('div:has(> img)').forEach(icon=>wrapper.append(icon))
  wrapper.prepend(input)
  host.replaceWith(wrapper)
  return input
}
function addPasswordReveal(input) {
  const field = input.parentElement
  const lockIcons = [...field.querySelectorAll('div:has(> img)')]
  field.classList.add('password-reveal-field')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'password-reveal'
  button.setAttribute('aria-label', 'Hold to show password')
  button.innerHTML = '<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="M247.31,124.76c-.35-.79-8.82-19.58-27.65-38.41C194.57,61.26,162.88,48,128,48S61.43,61.26,36.34,86.35C17.51,105.18,9,124,8.69,124.76a8,8,0,0,0,0,6.48c.35.79,8.82,19.58,27.65,38.41C61.43,194.74,93.12,208,128,208s66.57-13.26,91.66-38.35c18.83-18.83,27.3-37.62,27.65-38.41A8,8,0,0,0,247.31,124.76ZM128,176a48,48,0,1,1,48-48A48,48,0,0,1,128,176Zm32-48a32,32,0,1,1-32-32A32,32,0,0,1,160,128Z"/></svg>'

  const hide = () => { input.type = 'password' }
  button.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return
    button.setPointerCapture(event.pointerId)
    input.type = 'text'
  })
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    button.addEventListener(event, hide)
  }
  const isRevealKey = event => event.key === ' ' || event.key === 'Enter'
  button.addEventListener('keydown', event => {
    if (!isRevealKey(event)) return
    event.preventDefault()
    if (!event.repeat) input.type = 'text'
  })
  button.addEventListener('keyup', event => {
    if (!isRevealKey(event)) return
    event.preventDefault()
    hide()
  })
  field.append(button)
  function syncPasswordIcons() {
    const hasPassword = input.value.length > 0
    button.hidden = !hasPassword
    for (const icon of lockIcons) icon.hidden = hasPassword
    if (!hasPassword) hide()
  }
  input.addEventListener('input', syncPasswordIcons)
  input.addEventListener('change', syncPasswordIcons)
  syncPasswordIcons()
}
function prepare(root) {
  for (const el of root.querySelectorAll('[data-node-id]')) {
    const key = el.dataset.nodeId
    const name = el.dataset.name || ''
    if (/^(Search · |Dashboard Search Field)/.test(name)) {
      const placeholder = el.textContent.trim()
      makeInput(el, 'search', placeholder)
      continue
    }
    if (actions[key] || name.startsWith('Nav item · ')) {
      el.tabIndex = 0
      el.setAttribute('role','button')
      el.setAttribute('aria-label', name || el.textContent.trim())
    }
    if (root === desktop && actionMenuView.test(views[actions[key]?.[0]] || '')) {
      el.classList.add('directory-action-button')
    }
    const fields = {'3257:17386':['text','Admin ID'],'3257:17402':['password','Password'],'3257:17438':['email','Admin email'],'3257:13695':['password','New password'],'3257:13697':['password','Confirm new password']}
    if (fields[key]) {
      const input = makeInput(el,...fields[key])
      if (key === '3257:17402') addPasswordReveal(input)
    }
    if (['17443','17448','17453','17458','17463'].includes(key.split(':')[1])) makeInput(el,'text','Code digit')
    if (key === '3257:17418') {
      const box = document.createElement('input')
      box.type = 'checkbox'; box.className = el.className; box.setAttribute('aria-label','Remember me')
      el.replaceWith(box)
    }
  }
}
async function render() {
  const stamp = ++revision
  const id = Number(Object.keys(views).find(key=>views[key]===location.hash.slice(1)) || 13617)
  if (recoveryScreens.has(id)) {
    history.replaceState(null, '', '#' + views[13617])
    return render()
  }
  if (id !== 13617) {
    const session = await adminRequest('/session').catch(() => null)
    const profile = session?.ok ? await session.json().catch(() => null) : null
    if (stamp !== revision) return
    if (!session?.ok) {
      if (session?.status !== 401 && adminProfile && current !== 13617 && views[current]) {
        history.replaceState(null, '', '#' + views[current])
        showAuthMessage(desktop, navigator.onLine
          ? 'Could not verify your session. Try again when the server is back.'
          : 'No internet connection.')
        return
      }
      history.replaceState(null, '', '#' + views[13617])
      await render()
      if (current === 13617) showAuthMessage(desktop, session?.status === 401
        ? 'Sign in to continue.'
        : 'Could not verify your session. Check that the API is running.')
      return
    }
    adminProfile = profile
    preferences = { ...profile?.preferences }
    savedPreferences = { ...preferences }
  } else {
    adminProfile = null
    notificationFeed = null
    document.querySelector('.admin-notification-feed')?.remove()
  }
  try {
    await loadView(id)
  } catch {
    if (stamp === revision) showAuthMessage(desktop, 'Could not load the screen. Refresh to try again.')
    return
  }
  if (stamp !== revision) return
  dialog.close()
  current = id
  desktop.classList.toggle('admin-scroll-light', light())
  dialog.classList.toggle('admin-scroll-light', light())
  const tanodView = tanodViews.includes(id)
  document.querySelector('#admin-notification-panel')?.remove()
  desktop.innerHTML = templates.get(tanodView ? sections.Dispatchers[tanodViews.indexOf(id)] : id)
  addTanodNavigation(tanodView)
  bindBrandLogo(desktop)
  if (tanodView) renderTanodDirectory()
  prepare(desktop)
  attachBehaviors(desktop)
  addDashboardBackButton(id)
  const settingsCards = desktop.querySelector('[data-name="Profile and notifications"]')
  if (settingsCards) {
    const saveButton = [...desktop.querySelectorAll('button')].find(button => button.textContent.trim() === 'Save settings')
    const notifications = settingsCards.querySelector('[data-name="Notifications"]')
    if (saveButton && notifications) {
      saveButton.querySelector('p').textContent = 'Save notifications'
      saveButton.setAttribute('aria-label', 'Save notifications')
      saveButton.classList.add('settings-save-button')
      notifications.append(saveButton)
    }
  }
  if (views[id].startsWith('admin-dashboard')) {
    const greeting = paragraphs(desktop.querySelector('[data-name="Page title"]') || desktop)
      .find(label => label.textContent.trim() === 'Good morning')
    const greetingName = greeting?.nextElementSibling
    if (greetingName) {
      const displayName = adminDisplayName()
      greetingName.textContent = displayName ? displayName + '!' : ''
      greetingName.classList.add('dashboard-greeting-name')
    }
  }
  const name = desktop.querySelector('[data-name="Admin name value"] p')
  const email = desktop.querySelector('[data-name="Admin email value"] p')
  if (name) {
    name.textContent = adminProfile?.name || '—'
    name.title = name.textContent
  }
  if (email) email.textContent = adminProfile?.email || '—'
  const profileHeading = desktop.querySelector('[data-name="Admin profile heading"]')
  if (profileHeading && adminProfile) {
    profileHeading.querySelectorAll('.settings-edit-profile').forEach(button => button.remove())
    const avatar = document.createElement('img')
    avatar.className = 'settings-profile-photo'
    setAdminProfilePhoto(avatar)
    profileHeading.prepend(avatar)
    const edit = document.createElement('button')
    edit.type = 'button'
    edit.className = 'settings-edit-profile'
    edit.textContent = 'Edit profile'
    edit.setAttribute('aria-label', 'Edit admin profile')
    edit.onclick = event => {
      event.preventDefault()
      event.stopPropagation()
      try {
        showAdminProfileEditor()
      } catch (error) {
        console.error('Could not open the Admin profile editor:', error)
        const reason = error instanceof Error ? error.message : String(error)
        showAuthMessage(desktop, 'Edit profile error: ' + reason)
      }
    }
    profileHeading.append(edit)
  }
  desktop.querySelector('[data-name="Admin profile"] [data-name="Field · Account status"]')?.remove()
  const adminIdField = desktop.querySelector('[data-name="Admin profile"] [data-name="Field · Role"]')
  if (adminIdField) {
    adminIdField.querySelector('p').textContent = 'Admin ID'
    adminIdField.querySelector('[data-name="Role value"] p').textContent = adminProfile?.loginId || '—'
  }
  const adminProfileCard = desktop.querySelector('[data-name="Admin profile"]')
  if (adminProfileCard && adminProfile) appendDemographicDetails(adminProfileCard, adminProfile)
  renderDispatchers()
  const requests = desktop.querySelector('[data-name="All community reports"]')
  if (requests) loadAdminRequests(requests)
  const activity = desktop.querySelector('[data-name="Activity history"]')
  if (activity) loadAdminActivity(activity)
  const residents = desktop.querySelector('[data-name="Resident account directory"]')
  if (residents) loadResidentDirectory(residents)
  const attention = desktop.querySelector('[data-name="Attention filters"]')
  if (attention) loadNeedsAttention(attention)
  if (hasDispatcherPresence()) {
    loadDispatchers(stamp)
  }
  document.title = (tanodView ? 'Tanods' : desktop.firstElementChild.dataset.name || 'Admin') + ' | SagipLokal'
  addNotificationInbox()
  moveThemeToggleToSidebar()
  if (adminProfile) pollAdminNotifications()
  if (adminDirectoryPendingOpen && sections.Settings.includes(id)) {
    adminDirectoryPendingOpen = false
    showAdminDirectory()
  }
}

function bindBrandLogo(root) {
  const logo = root.querySelector('[data-name^="Sagip Lokal logo"]')
  if (!logo || logo.dataset.homeBound === 'true') return
  logo.dataset.homeBound = 'true'
  logo.classList.add('admin-brand-home')
  logo.setAttribute('role', 'button')
  logo.setAttribute('tabindex', '0')
  logo.setAttribute('aria-label', 'Go to Dashboard')
  logo.title = 'Dashboard'
  const goHome = () => navigateWithLoading(sections.Dashboard[Number(light())])
  logo.addEventListener('click', goHome)
  logo.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      goHome()
    }
  })
}

function showAddAdmin(refreshAccounts) {
  const panel = openAdminDirectoryPanel('Add Admin')
  const form = document.createElement('form')
  form.className = 'tanod-profile-form settings-admin-create-form'
  form.innerHTML = `
    <label>Full name<input name="name" required maxlength="160"></label>
    <label>Recovery email<input name="email" type="email" required maxlength="254"></label>
    <label>Password<input name="password" type="password" required minlength="10" maxlength="1024" autocomplete="new-password"></label>
    <label>Confirm password<input name="confirmation" type="password" required maxlength="1024" autocomplete="new-password"></label>
    <p role="status"></p>
    <div class="request-export-actions"><button type="button">Cancel</button><button type="submit">Add Admin</button></div>`
  const passwordField = form.querySelector('[name="password"]').closest('label')
  passwordField.before(createDemographicFields({}, true))
  const save = form.querySelector('[type="submit"]')
  const cancel = form.querySelector('[type="button"]')
  const message = form.querySelector('[role="status"]')
  cancel.onclick = () => dialog.close()
  form.onsubmit = async event => {
    event.preventDefault()
    if (save.disabled) return
    const { name, email, password, confirmation, gender, birthday } = Object.fromEntries(new FormData(form))
    if (password !== confirmation) {
      message.textContent = 'Passwords do not match.'
      form.elements.namedItem('confirmation').focus()
      return
    }
    save.disabled = cancel.disabled = true
    message.textContent = ''
    try {
      const response = await adminRequest('/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, gender, birthday: birthdayISO(birthday) })
      })
      const account = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(account.message || 'Could not create the admin account.')
      if (typeof refreshAccounts === 'function') refreshAccounts()
      if (dialog.open && form.isConnected) showStatusDialog('success', 'Admin account created', 'Admin ID: ' + account.loginId)
    } catch (error) {
      message.textContent = error.message
    } finally {
      save.disabled = cancel.disabled = false
    }
  }
  panel.append(form)
  form.elements.namedItem('name').focus()
}

async function showAdminDirectory() {
  if (!await confirmSettingsExit()) return
  const settings = desktop.querySelector('[data-name="Profile and notifications"]')
  if (!settings || settings.parentElement.querySelector('.settings-admin-directory')) return
  const directory = document.createElement('section')
  directory.className = 'settings-admin-directory'
  directory.innerHTML = `
    <header><button type="button" aria-label="Back to Dashboard" title="Back to Dashboard"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2>Admin Directory</h2><span></span></header>
    <div class="settings-directory-filters"><input type="search" aria-label="Search admins" placeholder="Search name or Admin ID">
      <div class="live-request-tabs" role="group" aria-label="Account filters"></div>
    </div>
    <div class="settings-directory-records">
      <table><thead><tr><th scope="col">Admin</th><th scope="col">Admin ID</th><th scope="col">Status</th><th scope="col">Last sign-in (PHT)</th></tr></thead><tbody></tbody></table>
      <p role="status"></p>
    </div>
    <footer></footer>`
  settings.style.display = 'none'
  settings.after(directory)
  const header = directory.querySelector('header')
  const bell = desktop.querySelector('.admin-inbox-button')
  let addButton
  const pageTitle = desktop.querySelector('[data-name="Page header"] [data-name="Title"] p')
  if (pageTitle) pageTitle.textContent = 'Admin Directory'
  header.querySelector('button').onclick = () => {
    navigateWithLoading(sections.Dashboard[Number(light())])
  }
  setAdminDirectoryNavSelected(true)
  if (adminProfile.canCreateAdmins && bell) {
    addButton = document.createElement('button')
    addButton.type = 'button'
    addButton.className = 'settings-directory-add'
    addButton.textContent = '+ Add Admin'
    addButton.onclick = () => showAddAdmin(loadAccounts)
    bell.before(addButton)
  }
  const search = directory.querySelector('input')
  const tabs = directory.querySelector('.live-request-tabs')
  const body = directory.querySelector('tbody')
  const message = directory.querySelector('[role="status"]')
  const footer = directory.querySelector('footer')
  const filters = {
    All: () => true,
    Active: account => account.account_status === 'active',
    Suspended: account => account.account_status === 'suspended',
    Flagged: account => Boolean(account.flagged_at)
  }
  let accounts = []
  let selected = 'All'
  let page = 1
  for (const label of Object.keys(filters)) {
    const button = document.createElement('button')
    button.type = 'button'
    button.dataset.filter = label
    button.onclick = () => { selected = label; draw(1) }
    tabs.append(button)
  }
  function draw(nextPage) {
    const query = search.value.trim().toLowerCase()
    const found = accounts.filter(account => [account.name, account.loginId].join(' ').toLowerCase().includes(query))
    for (const tab of tabs.children) {
      const label = tab.dataset.filter
      tab.textContent = label + ' ' + found.filter(filters[label]).length
      tab.setAttribute('aria-pressed', String(label === selected))
    }
    const matches = found.filter(filters[selected])
    const pages = Math.ceil(matches.length / directoryPageSize)
    page = Math.min(nextPage, Math.max(1, pages))
    const visible = matches.slice((page - 1) * directoryPageSize, page * directoryPageSize)
    header.querySelector('span').textContent = visible.length + ' shown'
    body.replaceChildren()
    message.replaceChildren()
    if (!visible.length) message.append(emptyState('No matching admin accounts', 'Try a different name or filter.'))
    for (const account of visible) {
      const row = body.insertRow()
      const name = document.createElement('button')
      name.type = 'button'
      name.append(adminDirectoryAvatar(account.loginId), account.name)
      row.insertCell().append(name)
      row.insertCell().textContent = account.loginId
      const status = row.insertCell()
      status.dataset.residentStatus = account.account_status
      status.textContent = adminAccountStatus(account)
      row.insertCell().textContent = account.last_sign_in
        ? new Date(account.last_sign_in).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : '—'
      row.onclick = () => showOtherAdminProfile(account, loadAccounts)
    }
    renderDirectoryPager(footer, page, pages, 'Admin Directory pages', draw)
  }
  async function loadAccounts() {
    message.textContent = 'Loading admin accounts…'
    try {
      const response = await adminRequest('/accounts')
      if (!response.ok) throw new Error('Admin directory unavailable')
      accounts = await response.json()
      if (directory.isConnected) draw(page)
    } catch {
      message.textContent = 'Could not load the Admin Directory. Reopen it to try again.'
    }
  }
  search.oninput = () => draw(1)
  search.focus()
  await loadAccounts()
}

function adminDirectoryAvatar(loginId) {
  const avatar = dispatcherAvatar()
  const image = avatar.querySelector('img')
  image.onerror = () => {
    image.onerror = null
    image.src = dispatcherPhotoPlaceholder
  }
  image.src = adminApi + '/accounts/' + encodeURIComponent(loginId) + '/photo'
  return avatar
}

function adminAccountStatus(account) {
  const status = account.account_status || 'unknown'
  return status[0].toUpperCase() + status.slice(1) + (account.flagged_at ? ' · Flagged' : '')
}

function showOtherAdminProfile(account, refreshAccounts) {
  const panel = openAdminDirectoryPanel('Admin profile')
  const summary = document.createElement('div')
  summary.className = 'dispatcher-profile-summary'
  const name = document.createElement('h3')
  name.textContent = account.name
  const id = document.createElement('p')
  id.textContent = account.loginId
  const status = document.createElement('p')
  status.dataset.residentStatus = account.account_status
  status.textContent = adminAccountStatus(account)
  summary.append(adminDirectoryAvatar(account.loginId), name, id, status)
  if (account.flagged_at && account.review_reason) {
    const reason = document.createElement('p')
    reason.textContent = account.review_reason
    summary.append(reason)
  }
  appendDemographicDetails(summary, account)
  panel.append(summary)
  const canManage = adminProfile.canCreateAdmins && account.loginId !== adminProfile.loginId
  if (!canManage && account.loginId !== adminProfile.loginId) return
  const actions = document.createElement('div')
  actions.className = 'dispatcher-profile-actions'
  const flagged = Boolean(account.flagged_at)
  const suspended = account.account_status === 'suspended'
  const options = [['activity', 'View Recent Logs', 'clock-counter-clockwise']]
  if (canManage) options.push([flagged ? 'unflag' : 'flag', flagged ? 'Unflag account' : 'Flag for review', 'flag', flagged ? 'positive' : 'warning'])
  if (canManage && (suspended || account.account_status === 'active')) {
    options.push([suspended ? 'restore' : 'suspend', suspended ? 'Restore access' : 'Suspend account', suspended ? 'lock-open' : 'lock', suspended ? 'positive' : 'danger'])
  }
  for (const [operation, label, symbol, tone] of options) {
    const button = document.createElement('button')
    button.type = 'button'
    if (tone) button.dataset.tone = tone
    button.innerHTML = `<img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/${symbol}-fill.svg"><span>${label}</span><span aria-hidden="true">›</span>`
    button.onclick = operation === 'activity'
      ? () => showAccountActivity({ ...account, id: account.loginId }, 'accounts', () => showOtherAdminProfile(account, refreshAccounts))
      : () => showAdminAccessForm(account, refreshAccounts, operation, label)
    actions.append(button)
  }
  panel.append(actions)
}

function openAdminDirectoryPanel(title, back = () => dialog.close()) {
  ++overlayRevision
  dialog.classList.remove('anchored-action-menu', 'viewport-filter-menu', 'centered-feedback', 'frame-feedback')
  Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
  const panel = document.createElement('section')
  panel.className = 'dispatcher-profile-panel'
  panel.innerHTML = '<header><button type="button" aria-label="Back"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2></h2></header>'
  panel.querySelector('h2').textContent = title
  panel.querySelector('button').onclick = back
  dialog.replaceChildren(panel)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  panel.querySelector('button').focus()
  return panel
}

function showAdminAccessForm(account, refreshAccounts, operation, label) {
  const panel = openAdminDirectoryPanel(label, () => showOtherAdminProfile(account, refreshAccounts))
  const form = document.createElement('form')
  form.className = 'tanod-profile-form'
  form.innerHTML = '<p></p><button type="submit">Confirm</button><p role="status"></p>'
  form.firstElementChild.textContent = account.name + ' · ' + account.loginId
  const reasonRequired = operation === 'flag' || operation === 'suspend'
  if (reasonRequired) {
    const reasonLabel = document.createElement('label')
    reasonLabel.innerHTML = 'Reason<input name="reason" required maxlength="300">'
    form.firstElementChild.after(reasonLabel)
  }
  panel.append(form)
  const save = form.querySelector('button')
  const message = form.querySelector('[role="status"]')
  form.onsubmit = async event => {
    event.preventDefault()
    if (save.disabled) return
    const reason = form.elements.namedItem('reason')?.value.trim() || ''
    if (reasonRequired && !reason) { message.textContent = 'Enter a reason.'; return }
    save.disabled = true
    try {
      const response = await adminRequest('/accounts/' + encodeURIComponent(account.loginId) + '/access', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, reason })
      })
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new Error(error.message || 'Could not update the admin account.')
      }
      refreshAccounts()
      if (dialog.open && panel.isConnected) {
        dialog.close()
        const banner = statusBanner('success', 'Admin account updated')
        banner.classList.add('admin-auth-message')
        banner.setAttribute('role', 'status')
        desktop.append(banner)
      }
    } catch (error) {
      message.textContent = error.message
    } finally {
      save.disabled = false
    }
  }
}

let adminPhotoVersion = 0
function setAdminProfilePhoto(image) {
  image.alt = 'Admin profile photo'
  image.onerror = () => {
    image.onerror = null
    image.src = 'assets/admin-avatar.png'
  }
  image.src = adminApi + '/profile/photo?v=' + adminPhotoVersion
}

function showAdminProfileEditor() {
  const stamp = ++overlayRevision
  const profile = adminProfile
  if (!profile) throw new Error('Admin profile is not loaded.')
  dialog.classList.remove('anchored-action-menu', 'viewport-filter-menu', 'centered-feedback', 'frame-feedback')
  for (const property of ['position', 'inset', 'margin', 'translate', 'width', 'height', 'max-width', 'max-height', 'overflow']) {
    dialog.style.removeProperty(property)
  }
  const panel = document.createElement('section')
  panel.className = 'dispatcher-profile-panel settings-profile-editor-panel'
  panel.innerHTML = `
    <header><button type="button" aria-label="Back to Admin profile"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2>Edit profile</h2></header>
    <div class="dispatcher-profile-summary"><img class="settings-profile-photo"><h3></h3><p></p></div>
    <form class="settings-profile-editor dispatcher-profile-editor-form">
      <label>Profile photo<input name="photo" type="file" accept="image/jpeg,image/png,image/webp"></label>
      <label>Full name<input name="name" required maxlength="160" autocomplete="name"></label>
      <label>Recovery email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
      <p role="status"></p>
      <div class="request-export-actions"><button type="submit">Save changes</button></div>
    </form>`
  const editor = panel.querySelector('form')
  editor.classList.toggle('light', light())
  const summary = panel.querySelector('.dispatcher-profile-summary')
  summary.querySelector('h3').textContent = profile.name || 'Administrator'
  summary.querySelector('p').textContent = profile.loginId || ''
  editor.querySelector('[name="email"]').closest('label').after(createDemographicFields(profile))
  const name = editor.elements.namedItem('name')
  const email = editor.elements.namedItem('email')
  const photo = editor.elements.namedItem('photo')
  const avatar = panel.querySelector('img.settings-profile-photo')
  setAdminProfilePhoto(avatar)
  let preview
  photo.onchange = () => {
    if (preview) URL.revokeObjectURL(preview)
    const file = photo.files[0]
    photo.setCustomValidity(file?.size > 5242880 ? 'Choose a photo up to 5 MB.' : '')
    preview = file && photo.validity.valid ? URL.createObjectURL(file) : null
    if (preview) avatar.src = preview
    else setAdminProfilePhoto(avatar)
    photo.reportValidity()
  }
  const cleanup = new MutationObserver(() => {
    if (editor.isConnected && dialog.open) return
    if (preview) URL.revokeObjectURL(preview)
    cleanup.disconnect()
  })
  cleanup.observe(dialog, { childList: true, attributes: true, attributeFilter: ['open'] })
  const message = editor.querySelector('[role="status"]')
  const save = editor.querySelector('[type="submit"]')
  name.value = profile.name || ''
  email.value = profile.email || ''
  panel.querySelector('header button').onclick = () => dialog.close()
  editor.onsubmit = async event => {
    event.preventDefault()
    if (save.disabled) return
    save.disabled = true
    message.textContent = ''
    try {
      const body = new FormData(editor)
      if (!photo.files.length) body.delete('photo')
      const birthday = editor.elements.namedItem('birthday')
      if (birthday) body.set('birthday', birthdayISO(birthday.value))
      const response = await adminRequest('/profile', {
        method: 'PATCH',
        body
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.message || 'Could not save your profile.')
      if (adminProfile?.loginId !== profile.loginId) return
      Object.assign(adminProfile, result)
      const profileCard = desktop.querySelector('[data-name="Admin profile"]')
      if (profileCard) appendDemographicDetails(profileCard, adminProfile)
      const nameValue = desktop.querySelector('[data-name="Admin name value"] p')
      if (nameValue) nameValue.title = nameValue.textContent = result.name
      const emailValue = desktop.querySelector('[data-name="Admin email value"] p')
      if (emailValue) emailValue.textContent = result.email
      const sidebarName = desktop.querySelector('.sidebar-admin-name')
      if (sidebarName) sidebarName.textContent = adminDisplayName()
      if (body.has('photo')) {
        adminPhotoVersion = Date.now()
        for (const image of desktop.querySelectorAll('.settings-profile-photo, .sidebar-profile > img')) setAdminProfilePhoto(image)
      }
      if (dialog.open && stamp === overlayRevision && editor.isConnected) showStatusDialog('success', 'Profile saved')
    } catch (error) {
      message.textContent = error.message
    } finally {
      save.disabled = false
    }
  }
  dialog.replaceChildren(panel)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  panel.querySelector('header button').focus()
}

function addTanodNavigation(selected) {
  const dispatcher = desktop.querySelector('[data-name="Nav item · Dispatchers"]')
  if (!dispatcher) return
  const makeNavButton = (name, label, icon, className = 'tanod-nav') => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = `${className} block h-[44px] relative rounded-[12px] shrink-0 w-[50px]`
    button.dataset.name = `Nav item · ${name}`
    button.setAttribute('aria-label', label)
    const weight = className === 'tanod-nav' ? `bold/${icon}-bold` : `fill/${icon}-fill`
    button.innerHTML = `<img class="tanod-nav-icon" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/${weight}.svg" alt="">`
    return button
  }
  const adminButton = makeNavButton('Admin Directory', 'Admin Directory', 'users-three', 'admin-directory-nav')
  const tanodButton = makeNavButton('Tanods', 'Tanods', 'police-car', 'tanod-nav')
  dispatcher.after(adminButton)
  adminButton.after(tanodButton)

  // Keep Resident Accounts directly below Tanods in both collapsed and expanded navigation.
  const residentButton = desktop.querySelector('[data-name="Nav item · Resident Accounts"]')
  if (residentButton) tanodButton.after(residentButton)

  if (selected) {
    tanodButton.setAttribute('aria-current', 'page')
    dispatcher.classList.remove('bg-[#c31a26]')
    dispatcher.classList.add('tanod-nav-inactive')
  }
}

function setAdminDirectoryNavSelected(selected) {
  const adminButton = desktop.querySelector('[data-name="Nav item · Admin Directory"]')
  const settingsButton = desktop.querySelector('[data-name="Nav item · Settings"]')
  adminButton?.classList.toggle('admin-directory-nav-selected', selected)
  adminButton?.classList.toggle('admin-directory-nav-inactive', !selected)
  if (selected) adminButton?.setAttribute('aria-current', 'page')
  else adminButton?.removeAttribute('aria-current')
  settingsButton?.classList.toggle('tanod-nav-inactive', selected)
  if (selected) settingsButton?.removeAttribute('aria-current')
}

function returnToSettingsFromAdminDirectory() {
  const directory = desktop.querySelector('.settings-admin-directory')
  if (!directory) return false
  directory.remove()
  const settings = desktop.querySelector('[data-name="Profile and notifications"]')
  if (settings) settings.style.removeProperty('display')
  desktop.querySelector('.settings-directory-add')?.remove()
  const title = desktop.querySelector('[data-name="Page header"] [data-name="Title"] p')
  if (title) title.textContent = 'Settings'
  setAdminDirectoryNavSelected(false)
  const settingsButton = desktop.querySelector('[data-name="Nav item · Settings"]')
  settingsButton?.setAttribute('aria-current', 'page')
  return true
}

async function openAdminDirectoryFromNav() {
  if (sections.Settings.includes(current)) {
    await showAdminDirectory()
    return
  }
  adminDirectoryPendingOpen = true
  await navigateWithLoading(sections.Settings[Number(light())])
}

function addDashboardBackButton(id) {
  if (views[id]?.startsWith('admin-dashboard')) return
  const card = desktop.querySelector(
    '[data-name="Dispatcher directory"], [data-name="Tanod directory"], [data-name="All community reports"], [data-name="Resident account directory"], [data-name="Activity history"], [data-name="Admin profile"]'
  )
  const heading = card?.querySelector(
    '[data-name="Directory heading"], [data-name="Requests heading"], [data-name="Activity heading"], [data-name="Admin profile heading"]'
  )
  if (!card || !heading || heading.querySelector('.admin-card-dashboard-back')) return
  const back = document.createElement('button')
  back.type = 'button'
  back.className = 'admin-card-dashboard-back'
  back.setAttribute('aria-label', 'Back to Dashboard')
  back.title = 'Back to Dashboard'
  back.innerHTML = '<img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg">'
  back.onclick = () => navigate(sections.Dashboard[Number(light())])
  heading.append(back)
}

async function renderTanodDirectory() {
  clearInterval(tanodRosterPollTimer)
  const header = desktop.querySelector('[data-name="Page header"]')
  header.querySelector('[data-name="Title"] p').textContent = 'Tanods'
  header.querySelector('[data-name="Button"]')?.remove()
  header.querySelector('[data-name^="Light mode toggle"]').dataset.destination = tanodViews[Number(!light())]

  const panel = desktop.querySelector('[data-name="Dispatcher directory"]')
  const heading = panel.querySelector('[data-name="Directory heading"]')
  heading.querySelector('[data-name="Directory title"] p').textContent = 'Tanod directory'
  const toolbar = panel.querySelector('[data-name="Directory filters"]')
  const searchHost = toolbar.querySelector('[data-name^="Search · "]')
  const tabs = toolbar.querySelector('[data-name="Dispatcher status tabs"]')
  panel.dataset.name = 'Tanod directory'
  panel.classList.add('tanod-directory')
  panel.innerHTML = `
    <div class="tanod-table-scroll">
      <table>
        <thead><tr><th scope="col">Tanod</th><th scope="col">Tanod ID</th><th scope="col">Area</th><th scope="col">Duty status</th></tr></thead>
        <tbody></tbody>
      </table>
    </div>`
  panel.prepend(heading, toolbar)
  const search = makeInput(searchHost, 'search', 'Search tanod name')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', 'Duty status')
  tabs.replaceChildren()
  const body = panel.querySelector('tbody')
  const loadingCell = body.insertRow().insertCell()
  loadingCell.colSpan = 4
  loadingCell.textContent = 'Loading tanod roster…'
  let tanodRoster
  try {
    const response = await adminRequest('/tanods')
    if (!response.ok) throw new Error('Roster unavailable')
    tanodRoster = (await response.json()).map(normalizeTanodRecord)
  } catch {
    loadingCell.textContent = 'Could not load the tanod roster. Reopen Tanods to try again.'
    return
  }
  if (!panel.isConnected) return
  const add = document.createElement('button')
  add.type = 'button'
  add.className = 'bg-[#c31a26] rounded-[8px] px-[14px] py-[10px] text-white'
  add.textContent = '+ Add tanod'
  add.onclick = () => showTanodProfile(null, created => {
    if (!created) { updateRows(); return }
    const addedTanod = normalizeTanodRecord(created)
    tanodRoster.push(addedTanod)
    tanodRoster.sort((a, b) => a.name.localeCompare(b.name))
    selectedStatus = 'All'
    search.value = ''
    const displayOrder = [...tanodRoster].sort((a, b) => Number(b.status === 'Available') - Number(a.status === 'Available')
      || a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }))
    page = Math.floor(displayOrder.indexOf(addedTanod) / directoryPageSize) + 1
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.status === 'All'))
    updateRows()
  })
  header.querySelector('[data-name="Header actions · pinned right"]')?.append(add)
  const footer = document.createElement('div')
  footer.className = 'tanod-directory-footer'
  panel.append(footer)
  let selectedStatus = 'All'
  let page = 1
  function updateRows() {
    const available = tanodRoster.filter(row => row.status === 'Available').length
    heading.querySelector('[data-name="Pill"] p').textContent = `${available} available / ${tanodRoster.length} total`
    for (const tab of tabs.children) {
      const status = tab.dataset.status
      tab.textContent = status + ' ' + tanodRoster.filter(row => status === 'All' || row.status === status).length
    }
    const term = search.value.trim().toLowerCase()
    const matches = tanodRoster.filter(tanod =>
      (selectedStatus === 'All' || tanod.status === selectedStatus)
        && [tanod.name, tanodDisplayId(tanod.id)].join(' ').toLowerCase().includes(term))
      .sort((a, b) => Number(b.status === 'Available') - Number(a.status === 'Available')
        || a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }))
    const pages = Math.ceil(matches.length / directoryPageSize)
    page = Math.min(page, Math.max(1, pages))
    body.replaceChildren()
    for (const tanod of matches.slice((page - 1) * directoryPageSize, page * directoryPageSize)) {
      const row = body.insertRow()
      row.className = 'tanod-profile-row'
      const identity = row.insertCell()
      identity.className = 'tanod-directory-identity'
      identity.append(tanodAvatar(tanod))
      const text = document.createElement('div')
      const name = document.createElement('span')
      name.textContent = tanod.name
      text.append(name)
      if (tanod.contact_number) {
        const contact = document.createElement('div')
        contact.textContent = tanod.contact_number
        text.append(contact)
      }
      identity.append(text)
      row.onclick = () => showTanodProfile(tanod, updateRows)
      row.insertCell().textContent = tanodDisplayId(tanod.id)
      row.insertCell().textContent = tanod.phase || 'Brgy. Yakal'
      const status = row.insertCell()
      status.textContent = tanod.status
      status.dataset.status = tanod.status.toLowerCase()
    }
    if (!body.rows.length) {
      const cell = body.insertRow().insertCell()
      cell.colSpan = 4
      cell.append(tanodRoster.length ? emptyState('No matching tanods', 'Try a different search or duty status.') : emptyState('No tanods yet', 'Add a tanod to start your roster.'))
    }
    renderDirectoryPager(footer, page, pages, 'Tanod pages', next => { page = next; updateRows() })
  }
  for (const status of ['All', 'Available', 'Unavailable', 'Off-duty']) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'dispatcher-flag-tab directory-filter'
    button.dataset.status = status
    button.setAttribute('aria-pressed', String(status === selectedStatus))
    button.onclick = () => {
      selectedStatus = status
      page = 1
      for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab === button))
      updateRows()
    }
    tabs.append(button)
  }
  search.addEventListener('input', () => { page = 1; updateRows() })
  updateRows()
  tanodRosterPollTimer = setInterval(async () => {
    if (!panel.isConnected) {
      clearInterval(tanodRosterPollTimer)
      return
    }
    if (document.hidden || dialog.open || panel.getClientRects().length === 0) return
    try {
      const response = await fetch(adminApi + '/tanods', {
        credentials: 'include',
        signal: AbortSignal.timeout(10000)
      })
      if (!response.ok) return
      const latest = (await response.json()).map(normalizeTanodRecord)
      if (panel.isConnected && JSON.stringify(latest) !== JSON.stringify(tanodRoster)) {
        tanodRoster = latest
        updateRows()
      }
    } catch { /* retry on the next poll */ }
  }, 5000)
}

function showTanodProfile(tanod, refreshRows) {
  const creating = !tanod
  ++overlayRevision
  overlayId = undefined
  dialog.classList.remove('anchored-action-menu', 'viewport-filter-menu', 'centered-feedback', 'frame-feedback')
  Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
  const panel = document.createElement('section')
  panel.className = creating ? 'dispatcher-profile-panel dispatcher-create-panel' : 'dispatcher-profile-panel'
  panel.innerHTML = `
    <header><button type="button" aria-label="Back to Tanod Directory"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2>Profile</h2></header>
    <div class="dispatcher-profile-summary"><h3></h3><p>Brgy. Yakal</p></div>
    <form class="tanod-profile-form">
      <label>Full name<input name="name" required maxlength="120"></label>
      <button type="submit">Save changes</button>
      <p role="status"></p>
    </form>`
  const summary = panel.querySelector('.dispatcher-profile-summary')
  const avatar = tanodAvatar(tanod)
  const image = avatar.querySelector('img')
  summary.prepend(avatar)
  const heading = summary.querySelector('h3')
  heading.textContent = tanod?.name || 'Add tanod'
  if (tanod) {
    const id = document.createElement('p')
    id.textContent = tanodDisplayId(tanod.id)
    summary.append(id)
    appendDemographicDetails(summary, tanod)
  }
  const back = panel.querySelector('header button')
  back.onclick = () => dialog.close()
  const form = panel.querySelector('form')
  const name = form.elements.namedItem('name')
  name.value = tanod?.name || ''
  name.closest('label').after(createDemographicFields(tanod || {}, creating))
  const gender = form.elements.namedItem('gender')
  const birthday = form.elements.namedItem('birthday')
  const contact = createTanodContactField(tanod?.contact_number)
  name.closest('label').after(contact)
  contact.after(form.querySelector('.staff-demographic-fields'))
  if (creating) {
    const submit = form.querySelector('button[type="submit"]')
    submit.textContent = 'Add tanod'
  }
  const photo = document.createElement('label')
  photo.className = 'tanod-create-photo'
  photo.innerHTML = 'Profile photo <input type="file" name="photo" accept="image/jpeg,image/png,image/webp">'
  form.prepend(photo)
  const picker = photo.querySelector('input')
  let preview
  picker.onchange = () => {
    const file = picker.files[0]
    const validType = !file || ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
    picker.setCustomValidity(file && (!validType || file.size > 5242880) ? 'Choose a JPG, PNG, or WebP photo up to 5 MB.' : '')
    if (preview) URL.revokeObjectURL(preview)
    preview = file && !picker.validationMessage ? URL.createObjectURL(file) : null
    image.src = preview || dispatcherPhotoPlaceholder
    if (!preview) picker.reportValidity()
  }
  const cleanup = new MutationObserver(() => {
    if (panel.isConnected && dialog.open) return
    if (preview) URL.revokeObjectURL(preview)
    cleanup.disconnect()
  })
  cleanup.observe(dialog, { childList: true, attributes: true, attributeFilter: ['open'] })
  name.addEventListener('input', () => name.setCustomValidity(''))
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const value = name.value.trim()
    if (!value) {
      name.setCustomValidity('Enter a name.')
      name.reportValidity()
      return
    }
    const save = form.querySelector('button[type="submit"]')
    if (save.disabled) return
    const message = form.querySelector('[role="status"]')
    save.disabled = true
    try {
      const body = new FormData()
      body.set('name', value)
      body.set('gender', gender.value)
      const birthdayValue = birthdayISO(birthday.value)
      const contactValue = form.elements.namedItem('contact').value.trim()
      body.set('birthday', birthdayValue)
      body.set('contact', contactValue)
      if (picker.files.length) body.set('photo', picker.files[0])
      const response = await adminRequest(creating ? '/tanods' : '/tanods/' + encodeURIComponent(tanod.id), {
        method: creating ? 'POST' : 'PATCH',
        body
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message)
      if (creating) {
        refreshRows(result)
        if (panel.isConnected) showTanodProfile(result, () => refreshRows())
        return
      }
      Object.assign(tanod, normalizeTanodRecord({
        ...result,
        birthday: result.birthday ?? (birthdayValue || null),
        contact_number: result.contact_number ?? (contactValue || null)
      }))
      heading.textContent = tanod.name
      appendDemographicDetails(summary, tanod)
      if (result.has_photo) {
        tanod.photoVersion = Date.now()
        image.src = adminApi + '/tanods/' + encodeURIComponent(tanod.id) + '/photo?v=' + tanod.photoVersion
      }
      refreshRows()
      message.textContent = 'Changes saved.'
    } catch (error) {
      message.textContent = error.message || 'Could not save changes. Please try again.'
    } finally {
      save.disabled = false
    }
  })
  dialog.replaceChildren(panel)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  back.focus()
}

function readNotificationInbox() {
  const key = 'sagip-admin-inbox-read:' + adminProfile.loginId
  let readIds = []
  try {
    const stored = JSON.parse(localStorage.getItem(key) || '[]')
    if (Array.isArray(stored)) readIds = stored
  } catch {}
  const read = new Set(readIds)
  const events = notificationFeed?.loginId === adminProfile.loginId ? notificationFeed.events : []
  return { key, readIds, items: events.map(item => ({ ...item, read: read.has(item.id) })) }
}

function updateNotificationBadge(items) {
  const button = desktop.querySelector('.admin-inbox-button')
  const unread = items.filter(item => !item.read).length
  if (!button) return
  document.querySelector('#admin-notification-panel:popover-open')?.dispatchEvent(new Event('inboxchange'))
  button.classList.toggle('has-unread', unread > 0)
  button.setAttribute('aria-label', unread ? `Notifications (${unread} unread)` : 'Notifications')
}

function moveThemeToggleToSidebar() {
  const toggle = desktop.querySelector('[data-name^="Light mode toggle"]')
  const profile = desktop.querySelector('.sidebar-profile')
  if (!toggle || !profile) return
  const isLight = light()
  toggle.className = 'sidebar-theme-toggle'
  toggle.setAttribute('aria-label', isLight ? 'Switch to dark mode' : 'Switch to light mode')
  toggle.innerHTML = `
    <span class="${isLight ? 'theme-selected' : ''}" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4m11.2 11.2L19 19M5 19l1.4-1.4M17.6 6.4 19 5"/></svg>
    </span>
    <span class="${isLight ? '' : 'theme-selected'}" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M21 14.4A9 9 0 0 1 9.6 3 9 9 0 1 0 21 14.4Z"/></svg>
    </span>`
  profile.before(toggle)
}

function addNotificationInbox() {
  if (!adminProfile?.loginId) return
  const header = desktop.querySelector('[data-name="Page header"]')
  const themeToggle = desktop.querySelector('[data-name^="Light mode toggle"]')
  const actions = themeToggle?.parentElement || header
  if (!actions) return
  actions.classList.add('admin-header-controls')
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'admin-inbox-button'
  button.classList.toggle('admin-inbox-light', light())
  button.title = 'Notifications'
  button.innerHTML = '<img src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/bell-fill.svg" alt="" width="22" height="22">'
  if (themeToggle && actions !== header) actions.prepend(button)
  else if (themeToggle) themeToggle.before(button)
  else actions.append(button)
  updateNotificationBadge(readNotificationInbox().items)
  const panel = document.createElement('section')
  panel.id = 'admin-notification-panel'
  panel.className = 'admin-notification-panel'
  panel.classList.toggle('light', light())
  panel.setAttribute('popover', 'auto')
  panel.setAttribute('aria-labelledby', 'admin-notification-title')
  panel.innerHTML = `<header><h2 id="admin-notification-title">Notifications</h2><button type="button" class="inbox-mark-read">Mark all as read</button></header>
    <div class="inbox-tabs" role="group" aria-label="Filter notifications">
      <button type="button" aria-pressed="true">All Notifications</button>
      <button type="button" aria-pressed="false">Unread (0)</button>
    </div>
    <ul class="inbox-list"></ul>`
  document.body.append(panel)
  button.setAttribute('popovertarget', panel.id)

  const [allTab, unreadTab] = panel.querySelector('.inbox-tabs').children
  const markRead = panel.querySelector('.inbox-mark-read')
  const list = panel.querySelector('.inbox-list')
  const date = new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila'
  })
  let unreadOnly = false
  function markItemsRead(ids) {
    const { key, readIds } = readNotificationInbox()
    const marked = new Set([...ids, ...readIds])
    try {
      localStorage.setItem(key, JSON.stringify([...marked].slice(0, 500)))
    } catch { return }
    updateNotificationBadge(readNotificationInbox().items)
  }
  function refresh() {
    const { items } = readNotificationInbox()
    const unread = items.filter(item => !item.read)
    unreadTab.textContent = 'Unread (' + unread.length + ')'
    markRead.disabled = unread.length === 0
    allTab.setAttribute('aria-pressed', String(!unreadOnly))
    unreadTab.setAttribute('aria-pressed', String(unreadOnly))
    const scrollTop = list.scrollTop
    const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.notificationId : null
    list.replaceChildren()
    for (const item of unreadOnly ? unread : items) {
      const row = document.createElement('li')
      row.className = item.read ? '' : 'inbox-unread'
      const entry = document.createElement('button')
      entry.type = 'button'
      entry.className = 'inbox-entry'
      entry.dataset.notificationId = item.id
      entry.onclick = () => {
        if (!item.read) markItemsRead([item.id])
        panel.hidePopover()
        const section = /^(online|offline):/.test(item.id) ? sections.Dispatchers : sections.Requests
        navigateWithLoading(section[Number(light())])
      }
      const icon = document.createElement('span')
      icon.className = 'inbox-row-icon'
      icon.setAttribute('aria-hidden', 'true')
      const avatar = document.createElement('img')
      avatar.src = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/user-circle-fill.svg'
      avatar.alt = ''
      icon.append(avatar)
      const message = document.createElement('span')
      message.textContent = item.message
      const timestamp = document.createElement('time')
      const recordedAt = new Date(item.at)
      if (!Number.isNaN(recordedAt.getTime())) {
        timestamp.dateTime = recordedAt.toISOString()
        timestamp.textContent = date.format(recordedAt)
      }
      entry.append(icon, message, timestamp)
      row.append(entry)
      list.append(row)
    }
    if (!list.children.length) {
      const empty = document.createElement('li')
      empty.className = 'inbox-empty'
      empty.append(unreadOnly ? emptyState('No unread notifications', 'You’re all caught up.') : emptyState('No notifications yet', 'New alerts will appear here.'))
      list.append(empty)
    }
    if (focusedId) {
      const focusedEntry = [...list.querySelectorAll('button')].find(entry => entry.dataset.notificationId === focusedId)
      ;(focusedEntry || unreadTab).focus({ preventScroll: true })
    }
    list.scrollTop = scrollTop
  }
  function position() {
    const bounds = button.getBoundingClientRect()
    const { clientWidth, clientHeight } = document.documentElement
    const panelWidth = Math.min(390, clientWidth - 24)
    panel.style.top = bounds.bottom + 8 + 'px'
    panel.style.right = Math.max(12, Math.min(clientWidth - bounds.right, clientWidth - panelWidth - 12)) + 'px'
    panel.style.maxHeight = Math.max(0, Math.min(350, clientHeight - bounds.bottom - 20)) + 'px'
  }
  allTab.onclick = () => { unreadOnly = false; refresh() }
  unreadTab.onclick = () => { unreadOnly = true; refresh() }
  markRead.onclick = () => markItemsRead(readNotificationInbox().items.map(item => item.id))
  panel.addEventListener('inboxchange', refresh)
  panel.addEventListener('resizeanchor', position)
  panel.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') { position(); refresh(); pollAdminNotifications() }
  })
}

function showAdminNotification(notification) {
  let feed = document.querySelector('.admin-notification-feed')
  if (!feed) {
    feed = document.createElement('div')
    feed.className = 'admin-notification-feed'
    feed.setAttribute('role', 'status')
    document.body.append(feed)
  }
  const type = notification.id.split(':')[0]
  playAdminNotificationSound(type)
  const kind = type === 'online' ? 'success' : ['offline', 'history'].includes(type) ? 'alert' : 'info'
  const item = statusBanner(kind, notification.message)
  feed.append(item)
  while (feed.childElementCount > 4) feed.firstElementChild.remove()
}

const adminNotificationSounds = {
  online: new Audio('assets/Online.mp3'),
  offline: new Audio('assets/Offline.mp3'),
  urgent: new Audio('assets/Urgent.mp3')
}
function playAdminNotificationSound(type) {
  const sound = type === 'online' ? adminNotificationSounds.online
    : type === 'offline' ? adminNotificationSounds.offline
      : ['urgent-request', 'history'].includes(type) ? adminNotificationSounds.urgent
        : null
  if (!sound) return
  sound.pause()
  sound.currentTime = 0
  sound.play().catch(() => {})
}

async function pollAdminNotifications() {
  if (!adminProfile || document.hidden || checkingNotifications) return
  const loginId = adminProfile.loginId
  checkingNotifications = true
  try {
    const response = await fetch(adminApi + '/notifications', {
      credentials: 'include', signal: AbortSignal.timeout(12000)
    })
    if (!response.ok) return
    const events = await response.json()
    if (adminProfile?.loginId !== loginId || !Array.isArray(events)) return
    const previous = notificationFeed?.loginId === loginId ? notificationFeed : null
    notificationFeed = { loginId, events }
    const { items } = readNotificationInbox()
    updateNotificationBadge(items)
    if (previous) {
      const known = new Set(previous.events.map(item => item.id))
      for (const item of items.filter(item => !item.read && !known.has(item.id)).slice(0, 4).reverse()) {
        showAdminNotification(item)
      }
    }
  } catch {
    // Keep the last successful feed during a temporary connection failure.
  } finally {
    checkingNotifications = false
  }
}

setInterval(pollAdminNotifications, 15000)
document.addEventListener('click', async event=>{
  for (let el=event.target; el && el!==document; el=el.parentElement) {
    if (el === dialog && event.target === dialog) { dialog.close(); return }
    const name = el.dataset?.name || ''
    if (el.dataset?.destination) { navigate(Number(el.dataset.destination)); return }
    if (name === 'Nav item · Admin Directory') {
      if (event.detail > 0) el.blur()
      openAdminDirectoryFromNav()
      return
    }
    if (name === 'Nav item · Settings' && returnToSettingsFromAdminDirectory()) {
      if (event.detail > 0) el.blur()
      return
    }
    const section = sections[name.replace('Nav item · ','')]
    if (section) {
      if (event.detail > 0) el.blur()
      navigateWithLoading(section[Number(light())])
      return
    }
    const action = actions[el.dataset?.nodeId]
    if (!action) continue
    let [id, mode] = action
    if (current === 13617 && Number(id) === 13943) {
      await signInAdmin()
      return
    }
    if (el.dataset.nodeId === '3257:17426') {
      if (!await confirmSettingsExit()) return
      const response = await adminRequest('/logout', { method: 'POST' }).catch(() => null)
      if (response?.ok) navigate(13617)
      else showAuthMessage(dialog, 'Could not sign out. Please try again.')
      return
    }
    if (!await handleFormAction(el, id)) return
    if (dialog.contains(el) && opener && / option$/i.test(name)) {
      const label = opener.querySelector('p') || opener
      const value = el.textContent.trim()
      if (label.childElementCount === 0 && value) {
        filterValues.set(opener.dataset.filterKey, value)
        label.textContent = value
      }
    }
    if (id === 'CLOSE' || id === 'BACK') { if(dialog.open) dialog.close(); else history.back(); return }
    id = Number(id)
    if (id === 17490) { navigateWithLoading(13617); return }
    if (!views[id]) continue
    if (mode === 'OVERLAY' || mode === 'SWAP') await showDialog(id,el)
    else navigate(id)
    return
  }
})
async function showDialog(id, trigger) {
  const stamp = ++overlayRevision
  if (/^dispatcher-row-actions-overlay-menu/.test(views[id])) dispatcherManaging = Boolean(selectedDispatcher)
  if (/^(?:resident-account-actions|deactivated-resident-actions)/.test(views[id])) dispatcherManaging = false
  if (!dialog.open) opener = trigger
  try {
    await loadView(id)
  } catch {
    if (stamp === overlayRevision) showAuthMessage(dialog.open ? dialog : desktop, 'Could not open the dialog. Try again.')
    return
  }
  if (stamp !== overlayRevision) return
  overlayId = id
  dialog.classList.remove('dispatcher-password-dialog')
  const [width,height] = frameSizes[id]
  dialog.style.width = width + 'px'
  dialog.style.height = height + 'px'
  dialog.innerHTML = templates.get(id)
  if(!dialog.open) dialog.showModal()
  prepare(dialog)
  attachBehaviors(dialog)
  if (/^add-dispatcher-(?:overlay|step-2-login-details)/.test(views[id])) {
    const step = views[id].includes('step-2') ? 2 : 1
    dialog.style.width = '560px'
    dialog.style.height = 'auto'
    const card = dialog.firstElementChild
    card.classList.add('dispatcher-setup-card')
    card.classList.toggle('light', light())
    const progress = document.createElement('div')
    progress.className = 'dispatcher-setup-progress'
    progress.innerHTML = `<span>Step ${step} of 2</span><progress aria-label="Account setup progress" value="${step}" max="2"></progress>`
    card.prepend(progress)
  }
  if (/^(?:add-dispatcher-overlay|edit-dispatcher)/.test(views[id])) {
    addDispatcherPhotoPicker()
    addDispatcherDemographicFields(draft, views[id].startsWith('add-dispatcher-overlay'))
  }
  if (/^add-dispatcher-(?:overlay|step-2-login-details)/.test(views[id])) {
    const panel = document.createElement('section')
    panel.className = 'dispatcher-profile-panel dispatcher-create-panel'
    const form = dialog.firstElementChild
    const header = document.createElement('header')
    const back = form.querySelector('[data-name^="Close "]')
    back.innerHTML = '<img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg">'
    back.setAttribute('aria-label', 'Back to Dispatcher Directory')
    const title = document.createElement('h2')
    title.textContent = 'Profile'
    header.append(back, title)
    const summary = document.createElement('div')
    summary.className = 'dispatcher-profile-summary'
    const pickerAvatar = form.querySelector('.dispatcher-photo-picker .dispatcher-presence-avatar')
    summary.append(pickerAvatar || dispatcherAvatar())
    const heading = document.createElement('h3')
    heading.textContent = views[id].includes('step-2') ? 'Set login details' : 'Add dispatcher'
    summary.append(heading)
    form.querySelector('[data-name$="heading"]')?.remove()
    panel.append(header, summary, form)
    dialog.replaceChildren(panel)
    Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
    dialog.classList.remove('anchored-action-menu', 'viewport-filter-menu', 'centered-feedback', 'frame-feedback')
    dialog.scrollTop = 0
    panel.querySelector('input:not([type="file"]), button')?.focus()
    return
  }
  dialog.style.inset = ''
  dialog.style.margin = ''
  const anchoredMenu = actionMenuView.test(views[id]) && Boolean(opener?.isConnected)
  dialog.classList.toggle('anchored-action-menu', anchoredMenu)
  if (/^(dispatcher-row-actions|more-dispatcher-actions|dispatcher-account-access-controls)/.test(views[id])) {
    dialog.style.height = 'auto'
    const menu = dialog.firstElementChild
    menu.style.height = 'auto'
    for (const button of menu.querySelectorAll('button, a')) {
      const name = button.dataset.name || ''
      const suspended = selectedDispatcher?.status === 'Suspended'
      if (/^(Close |Refer for account recovery|Send password reset)/i.test(name)
          || (name === 'Suspend account action' && suspended)
          || (name === 'Restore access action' && !suspended)) {
        button.remove()
      } else if (name === 'Restore access action') {
        button.querySelector('p').textContent = 'Unsuspend account'
        button.classList.add('dispatcher-positive-action')
      } else if (name === 'Flag for review action' && selectedDispatcher?.flagged_at) {
        button.querySelector('p').textContent = 'Unflag account'
        button.classList.add('dispatcher-positive-action')
        delete button.dataset.nodeId
        button.onclick = async () => {
          await unflagDispatcher()
        }
      }
    }
  }
  const feedback = /(?:added-confirmation|changes-saved|saved-feedback|copied-feedback|export-preview-feedback|password-updated|result-overlay|deactivated-confirmation)/.test(views[id])
  if (feedback && !views[id].includes('added-confirmation')) {
    const [title, detail] = paragraphs(dialog).map(p => p.textContent.trim())
      .filter(text => text && !/^(?:view\b|done$|close$|ok$)/i.test(text))
    if (title) {
      if (views[id].includes('settings-saved')) {
        dialog.classList.remove('centered-feedback', 'frame-feedback', 'viewport-filter-menu')
        Object.assign(dialog.style, { width: '420px', height: 'auto' })
        const banner = statusBanner('success', title, detail, () => dialog.close())
        banner.setAttribute('role', 'status')
        dialog.replaceChildren(banner)
        banner.querySelector('button').focus()
      } else showStatusDialog(views[id].includes('export-preview') ? 'info' : 'success', title, detail)
      return
    }
  }
  dialog.classList.toggle('centered-feedback', feedback)
  dialog.classList.toggle('frame-feedback', feedback && width === 1440 && height === 1024)
  if (views[id].includes('added-confirmation')) {
    const card = dialog.firstElementChild?.firstElementChild
    if (card) {
      card.classList.add('admin-credentials-success')
      dialog.replaceChildren(card)
      dialog.classList.remove('centered-feedback', 'frame-feedback')
      Object.assign(dialog.style, { width: '460px', height: 'auto' })
      styleConfirmation(card, 'success')
      return
    }
  }
  if (/^(?:log-out|deactivate-resident-account|flag-account|suspend-account|restore-access)-confirmation-overlay/.test(views[id])) {
    const card = dialog.firstElementChild?.firstElementChild
    if (card) styleConfirmation(card, !views[id].startsWith('restore-access'))
  }
  if (opener?.matches('.dispatcher-record') &&
      /^(?:edit-dispatcher|(?:flag-account|suspend-account|restore-access)-confirmation)/.test(views[id])) {
    if (views[id].startsWith('edit-dispatcher')) {
      const form = dialog.querySelector('.dispatcher-photo-form')
      if (form) {
        form.querySelector('[data-name="Close dialog"]')?.remove()
        const formActions = form.querySelector('[data-name$="form buttons"]')
        for (const button of formActions?.querySelectorAll('button') || []) {
          if (/^cancel$/i.test(button.innerText.trim())) button.remove()
        }
        form.classList.add('dispatcher-inline-reason-form', 'dispatcher-inline-edit-form')
        dialog.replaceChildren(form)
      }
    } else {
      const card = dialog.querySelector('.admin-confirmation-card')
      if (card) {
        card.querySelector('.settings-exit-icon')?.remove()
        card.querySelector('.settings-exit-close')?.remove()
        card.classList.remove('admin-confirmation-card')
        card.classList.add('dispatcher-inline-reason-form')
        dialog.replaceChildren(card)
      }
    }
    wrapDispatcherPanelAction()
    return
  }
  const anchoredFilter = !feedback && !anchoredMenu && opener?.isConnected
    && /filter|date-range|activity-date/.test(views[id])
  dialog.classList.toggle('viewport-filter-menu', Boolean(anchoredFilter))
  if (feedback) {
    positionFeedbackDialog()
  } else if (anchoredMenu) {
    positionActionMenu()
  } else if (anchoredFilter) {
    positionFilterMenu()
  }
}
document.addEventListener('keydown',event=>{
  if (['Enter',' '].includes(event.key) && event.target.matches('[role=button]:not(button):not(input)')) { event.preventDefault(); event.target.click() }
  else if(event.key==='Enter' && current===13617 && event.target.matches('input.editor')) desktop.querySelector('[data-node-id="3257:13634"]').click()
  if(event.key==='Escape' && dialog.open) dialog.close()
})
function paragraphs(root) {
  return [...root.querySelectorAll('p')]
}
function routeControl(el, destination) {
  el.dataset.destination = destination
  el.tabIndex = 0
  el.setAttribute('role','button')
}
function attachBehaviors(root) {
  for (const el of root.querySelectorAll('[data-name^="Nav item · "]')) el.dataset.caption = el.dataset.name.slice(11)
  const profile = root.querySelector('[data-name="Collapsed admin profile"]')
  if (profile) {
    profile.classList.add('sidebar-profile')
    profile.innerHTML = '<img src="assets/admin-avatar.png" width="32" height="32" alt="Admin profile"><span><strong class="sidebar-admin-name"></strong>Administrator</span><button type="button" aria-label="Log out"><img src="assets/admin-sign-out.svg" width="24" height="24" alt=""></button>'
    const name = profile.querySelector('.sidebar-admin-name')
    setAdminProfilePhoto(profile.querySelector('img'))
    name.textContent = adminDisplayName()
    profile.querySelector('button').onclick = event => showDialog(17421,event.currentTarget)
  }
  const tabs = root.querySelector('[data-name="Attention filters"]')
  if (tabs) for (const p of paragraphs(tabs)) {
    const ids = {All:[14306,14429],Urgent:[14348,14471],Unassigned:[14388,14513]}[p.textContent.trim().split(/\s/)[0]]
    if (ids) routeControl(p.closest('a,button') || p.parentElement,ids[Number(light())])
  }
  for (const el of root.querySelectorAll('[data-name="View all link"]')) routeControl(el,sections.Requests[Number(light())])
  for (const el of root.querySelectorAll('[data-node-id]')) {
    const target = actions[el.dataset.nodeId]?.[0]
    if (!/^(15737|15742|16671|16677|16683|16692|17151|17156)$/.test(target)) continue
    const p = el.querySelector('p')
    if (p) {
      el.dataset.filterKey = views[current].split('-')[0] + ':' + p.textContent.trim()
      if (filterValues.has(el.dataset.filterKey)) p.textContent = filterValues.get(el.dataset.filterKey)
    }
  }
  for (const row of root.querySelectorAll('[data-name^="Notification · "]')) {
    const button = row.querySelector('button')
    if (!button) continue
    const key = row.dataset.name
    const display = enabled => {
      button.setAttribute('aria-checked',String(enabled))
      button.querySelector('p').textContent = enabled ? 'ON' : 'OFF'
    }
    button.setAttribute('role','switch')
    button.classList.add('settings-notification-switch')
    button.setAttribute('aria-label',key.slice(15))
    display(preferences[key] !== false)
    button.onclick = () => {
      preferences[key] = button.getAttribute('aria-checked') !== 'true'
      display(preferences[key])
    }
  }
  for (const host of root.querySelectorAll('[data-name^="Input · "]')) {
    const field = root === dialog && host.closest('[data-name="Reason for account action"]')
      ? 'Review reason' : host.dataset.name.slice(8)
    if (field === 'Mobile number' && root === dialog && /edit-dispatcher/.test(views[overlayId])) {
      host.closest('[data-name="Field · Mobile number"]')?.remove()
      continue
    }
    if (field === 'Role') {
      if (root === dialog && /^add-dispatcher-overlay/.test(views[overlayId])) host.closest('[data-name="Field · Role"]')?.remove()
      else if (root === dialog && /edit-dispatcher/.test(views[overlayId])) host.textContent = 'Dispatcher'
      continue
    }
    const input = makeInput(host,/password/i.test(field)?'password':/email/i.test(field)?'email':'text',field)
    input.dataset.field = field
    input.required = field !== 'Mobile number'
    if (field === 'Review reason') {
      input.maxLength = 300
      input.addEventListener('input', () => input.setCustomValidity(''))
    }
    input.value = field === 'Review reason' ? '' : draft[field] || ''
    if (field !== 'Review reason' && !/password/i.test(field)) input.oninput = () => { draft[field] = input.value }
    if (field === 'Permanent password') {
      input.autocomplete = 'new-password'
      input.minLength = 10
      input.maxLength = 1024
      const group = input.parentElement.closest('[data-name="Field · Permanent password"]')
      const confirmation = group.cloneNode(true)
      confirmation.removeAttribute('data-node-id')
      confirmation.removeAttribute('data-name')
      confirmation.classList.remove('h-[64px]', 'overflow-clip')
      confirmation.querySelector('p').textContent = 'Confirm password'
      const confirmInput = confirmation.querySelector('input')
      confirmInput.value = ''
      confirmInput.dataset.field = 'Confirm dispatcher password'
      confirmInput.placeholder = 'Confirm password'
      confirmInput.setAttribute('aria-label', 'Confirm password')
      const mismatch = document.createElement('p')
      mismatch.id = 'dispatcher-password-mismatch'
      mismatch.className = 'dispatcher-password-mismatch'
      mismatch.setAttribute('role', 'alert')
      mismatch.hidden = true
      mismatch.textContent = 'Passwords do not match.'
      confirmation.append(mismatch)
      confirmInput.setAttribute('aria-describedby', mismatch.id)
      for (const field of [input, confirmInput]) {
        field.addEventListener('input', () => {
          if (input.value !== confirmInput.value) return
          mismatch.hidden = true
          confirmInput.removeAttribute('aria-invalid')
        })
      }
      group.after(confirmation)
      dialog.style.height = 'auto'
      dialog.classList.add('dispatcher-password-dialog')
      addPasswordReveal(input)
      addPasswordReveal(confirmInput)
    }
  }
  if (root === dialog) {
    const profile = root.querySelector('[data-name="Selected dispatcher profile"]')
    if (profile && selectedDispatcher?.flagged_at) {
      const review = document.createElement('div')
      review.className = 'dispatcher-review-details'
      const details = document.createElement('p')
      details.textContent = `Flagged by ${selectedDispatcher.reviewed_by} · ${new Date(selectedDispatcher.flagged_at).toLocaleString()}\n${selectedDispatcher.review_reason}`
      const clear = document.createElement('button')
      clear.type = 'button'
      clear.textContent = 'Clear flag'
      clear.onclick = async () => {
        await unflagDispatcher()
      }
      review.append(details, clear)
      profile.append(review)
      profile.closest('[data-name$="overlay card"]')?.classList.add('dispatcher-review-card')
    }
    const confirmation = root.querySelector('[data-name="Permanent password card"] > p')
    if (confirmation) confirmation.textContent = draft.id || ''
    const idCard = root.querySelector('[data-name="Generated Company ID value row"] p')
    if (idCard) idCard.textContent = draft.id || 'Assigned when saved'
    for (const field of root.querySelectorAll('[data-name^="Profile field · "]')) {
      const prop = field.dataset.name.split(' · ')[1]
      const labels = paragraphs(field)
      if (labels.length > 1) labels.at(-1).textContent = prop === 'role' ? 'Dispatcher' : selectedDispatcher?.[prop] || ''
    }
    for (const button of root.querySelectorAll('[data-name="Print button"],[data-name="Download PDF button"],[data-name="Download CSV button"]')) {
      button.onclick = event => {
        event.stopPropagation()
        if(button.dataset.name !== 'Download CSV button') { window.print(); return }
        const headers = paragraphs(root.querySelector('[data-name="Preview table headings"]')).map(p=>p.textContent.trim())
        const url = URL.createObjectURL(new Blob([headers.join(',')+'\r\n'],{type:'text/csv;charset=utf-8'}))
        const link = document.createElement('a')
        link.href = url
        link.download = views[overlayId].includes('resident')?'resident-accounts.csv':'activity-log.csv'
        link.click()
        setTimeout(()=>URL.revokeObjectURL(url),1000)
      }
    }
  }
  const digits = [...root.querySelectorAll('[aria-label="Code digit"]')]
  digits.forEach((digit,i)=>{
    digit.oninput = () => {digit.value = digit.value.replace(/\D/g,''); if(digit.value) digits[i+1]?.focus()}
    digit.onkeydown = e => {if(e.key==='Backspace' && !digit.value) digits[i-1]?.focus()}
    digit.onpaste = e => {const value=e.clipboardData.getData('text').replace(/\D/g,'');if(value){e.preventDefault();[...value].slice(0,digits.length-i).forEach((v,n)=>digits[i+n].value=v);digits[Math.min(i+value.length,digits.length-1)].focus()}}
  })
  const adminId = root.querySelector('[aria-label="Admin ID"]')
  if(adminId && root === desktop) {
    adminId.value = localStorage.getItem('sagip-remembered-id') || ''
    const remember = root.querySelector('input[type=checkbox]')
    if(remember) remember.checked = Boolean(adminId.value)
  }
  const search = root.querySelector('input[type=search]')
  if (root === desktop && search?.closest('[data-name="Activity history"]')) return
  if (root === desktop && search?.closest('[data-name="All community reports"], [data-name="Resident account directory"]')) return
  if (root === desktop && search?.closest('[data-name="Tanod directory"]')) return
  if (root === desktop && search && root.querySelector('[data-name="Dispatcher directory"]')) {
    search.placeholder = 'Search name, email, or Company ID'
    search.setAttribute('aria-label', search.placeholder)
    search.addEventListener('input', () => {
      dispatcherPage = 1
      renderDispatchers()
    })
    return
  }
  if(search) {
    const wrapper = search.parentElement
    const results = document.createElement('div')
    results.className='search-results'
    results.hidden=true
    results.setAttribute('aria-live','polite')
    wrapper.after(results)
    function updateResults() {
      renderDispatchers()
      const query = search.value.trim().toLowerCase()
      results.replaceChildren()
      results.hidden = !query
      if(!query) return
      const rect = wrapper.getBoundingClientRect()
      const parentRect = results.offsetParent.getBoundingClientRect()
      const scale = viewportScale
      results.style.left = (rect.left-parentRect.left)/scale+'px'
      results.style.top = (rect.bottom-parentRect.top)/scale+'px'
      results.style.width = rect.width/scale+'px'
      const matches = /dashboard|dispatchers/.test(views[current]) ? dispatchers.filter(p=>(p.name+' '+p.email).toLowerCase().includes(query)) : []
      const message = document.createElement('span')
      message.textContent = matches.length ? matches.map(p=>p.name).join(', ') : 'No matching results'
      const clear = document.createElement('button')
      clear.textContent='Clear search'
      clear.onclick=()=>{search.value='';dispatcherPage=1;updateResults();search.focus()}
      results.append(message,clear)
    }
    search.addEventListener('input', () => { dispatcherPage = 1; updateResults() })
    search.addEventListener('focus',updateResults)
    search.addEventListener('keydown',e=>{if(e.key==='Escape')results.hidden=true})
    wrapper.parentElement.addEventListener('focusout',e=>{
      if (!wrapper.contains(e.relatedTarget) && !results.contains(e.relatedTarget)) results.hidden=true
    })
  }
}
function hasDispatcherPresence() {
  return desktop.querySelector('[data-name="Dispatcher directory"], [data-name="Dispatcher availability"]')
}

let presenceRequestPending = false
async function loadDispatchers(stamp, quiet = false) {
  if (quiet && presenceRequestPending) return
  presenceRequestPending = true
  try {
    const response = quiet
      ? await fetch(adminApi + '/dispatchers', { credentials: 'include', signal: AbortSignal.timeout(10000) })
      : await adminRequest('/dispatchers')
    if (!response.ok) throw new Error('Could not load dispatchers.')
    const rows = await response.json()
    if (revision !== stamp || (quiet && (dialog.open || desktop.querySelector('.directory-page-editor')))) return
    dispatchers.splice(0, dispatchers.length, ...rows.map(row => ({ ...row, role: 'Dispatcher' })))
    renderDispatchers()
    renderDispatcherPresence()
  } catch {
    if (!quiet && revision === stamp) showAuthMessage(desktop, 'Could not load dispatchers. Try reopening the directory.')
  } finally {
    presenceRequestPending = false
  }
}

function renderDispatcherPresence() {
  const card = desktop.querySelector('[data-name="Dispatcher availability"]')
  if (!card) return
  const online = dispatchers.filter(row => row.status === 'Online')
  const count = card.querySelector('[data-name="Online count"] p')
  if (count) count.textContent = online.length + ' online'
  const metric = desktop.querySelector('[data-name="Metric · Dispatchers online"]')
  if (metric) {
    const labels = paragraphs(metric)
    if (labels[1]) labels[1].textContent = online.length
    if (labels[2]) labels[2].textContent = 'Active sessions'
  }
  card.querySelector('.dispatcher-presence-list')?.remove()
  const list = document.createElement('div')
  list.className = 'dispatcher-presence-list'
  for (const row of online) {
    const entry = document.createElement('div')
    entry.className = 'dispatcher-presence-row'
    const avatar = dispatcherAvatar(row.id)
    const identity = document.createElement('div')
    const name = document.createElement('strong')
    name.textContent = row.name
    identity.append(name)
    if (row.email) {
      const email = document.createElement('span')
      email.textContent = row.email
      identity.append(email)
    }
    const status = document.createElement('span')
    status.className = 'dispatcher-presence-status'
    status.textContent = 'Online'
    entry.append(avatar, identity, status)
    list.append(entry)
  }
  if (!online.length) list.append(emptyState('No dispatchers online', 'Dispatchers will appear here when they come online.'))
  card.append(list)
}

setInterval(() => {
  if (!document.hidden && !dialog.open && hasDispatcherPresence()) loadDispatchers(revision, true)
}, 5000)

async function createDispatcher() {
  if (creatingDispatcher) return false
  const password = dialog.querySelector('input[data-field="Permanent password"]')?.value
  const confirmation = dialog.querySelector('input[data-field="Confirm dispatcher password"]')
  if (password !== confirmation?.value) {
    dialog.querySelector('#dispatcher-password-mismatch').hidden = false
    confirmation.setAttribute('aria-invalid', 'true')
    confirmation.focus()
    return false
  }
  creatingDispatcher = true
  dialog.inert = true
  showAuthMessage(dialog, '')
  try {
    const response = await adminRequest('/dispatchers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: draft['Full name'],
        email: draft['Official email'],
        password,
        gender: draft.Gender,
        birthday: birthdayISO(draft.Birthday)
      })
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      showAuthMessage(dialog, result.message || 'Could not create the dispatcher.')
      return false
    }
    selectedDispatcher = { ...result, role: 'Dispatcher' }
    dispatchers.push(selectedDispatcher)
    draft.id = result.id
    await saveDispatcherPhoto(result.id)
    delete draft['Permanent password']
    renderDispatchers()
    return dialog.open
  } catch {
    showAuthMessage(dialog, connectionMessage() + ' Check the directory before retrying the save.')
    return false
  } finally {
    dialog.inert = false
    creatingDispatcher = false
  }
}

async function handleFormAction(el, target) {
  const name = el.dataset.name || ''
  if ([17662,14763].includes(Number(target)) && !dialog.open) {
    draft = {}
  }
  if (/Continue to dispatcher login details|Create dispatcher account|Save dispatcher|Save permanent password/i.test(name)) {
    for (const input of dialog.querySelectorAll('input[required], select[required]')) if (!input.reportValidity()) return false
  }
  if (/Create dispatcher account/i.test(name)) {
    return createDispatcher()
  }
  if (dialog.open && /dispatcher/.test(views[overlayId])) {
    if (/^Save dispatcher$/i.test(name)) {
      return updateDispatcher({
        operation: 'edit', name: draft['Full name'], email: draft['Official email'],
        gender: draft.Gender, birthday: birthdayISO(draft.Birthday)
      })
    }
    if (/^Save permanent password$/i.test(name)) {
      return updateDispatcher({
        operation: 'password',
        password: dialog.querySelector('input[data-field="New permanent password"]')?.value
      })
    }
    if (/^View dispatcher activity$/i.test(name)) {
      await showDispatcherActivity()
      return false
    }
    if (/^Refer for account recovery(?: action)?$/i.test(name)) {
      return updateDispatcher({ operation: 'referRecovery' })
    }
  }
  if ([16942,16955,16968,17887,17900,17913].includes(overlayId) && dispatcherManaging) {
    const operation = {16988:'suspend',17933:'suspend',16995:'restore',17940:'restore',16981:'flag',17926:'flag'}[target]
    if (operation) {
      const reason = dialog.querySelector('input[data-field="Review reason"]')
      reason?.setCustomValidity(reason.value.trim() ? '' : 'Enter a reason.')
      if (!reason?.reportValidity()) return false
      return updateDispatcher({ operation, reason: reason.value.trim() })
    }
  }
  if (current === 13639 && Number(target) === 13657) {
    const email = desktop.querySelector('input[type=email]')
    email.required = true
    if (!email.reportValidity()) return false
  }
  if ([13657,17467].includes(current) && Number(target) === 13680) {
    for (const digit of desktop.querySelectorAll('[aria-label="Code digit"]')) {
      digit.required = true
      if (!digit.reportValidity()) return false
    }
  }
  if (current === 13680 && Number(target) === 13705) {
    const [password,confirm] = desktop.querySelectorAll('input[type=password]')
    password.setCustomValidity(password.value.length>=8 && /[^a-z]/i.test(password.value)?'':'Use at least eight characters and include a number, symbol, or space.')
    confirm.setCustomValidity(password.value===confirm.value?'':'The passwords must match.')
    if (!password.reportValidity() || !confirm.reportValidity()) return false
  }
  if ([15983,17648].includes(Number(target))) {
    if (!await saveAdminPreferences()) return false
  }
  if (/Copy.*(?:Company ID|password)/i.test(name) && draft.id) navigator.clipboard?.writeText(draft.id).catch(()=>{})
  return true
}
function showDispatcherActivity() {
  return showAccountActivity(selectedDispatcher, 'dispatchers')
}

async function showAccountActivity(account, collection, backToProfile) {
  const dispatcher = account
  if (!dispatcher?.id) return
  const stamp = ++overlayRevision
  dialog.classList.remove('anchored-action-menu', 'centered-feedback', 'frame-feedback', 'viewport-filter-menu')
  Object.assign(dialog.style, { width: '440px', height: 'auto', inset: '', margin: '' })
  const card = document.createElement('div')
  card.className = 'dispatcher-activity-card'
  card.classList.toggle('light', light())
  const title = document.createElement('h2')
  title.textContent = 'Activity'
  card.classList.add('dispatcher-profile-activity')
  const subject = document.createElement('p')
  subject.textContent = collection === 'residents'
    ? account.name + ' · Admin changes to this account today (PHT)'
    : account.name + ' · ' + account.id
  const entries = document.createElement('ul')
  entries.setAttribute('aria-live', 'polite')
  const close = document.createElement('button')
  close.type = 'button'
  close.textContent = '×'
  close.setAttribute('aria-label', 'Close activity')
  close.onclick = () => dialog.close()
  const heading = document.createElement('header')
  heading.append(title, close)
  card.append(heading, subject, entries)
  dialog.replaceChildren(card)
  if (backToProfile || opener?.matches('.dispatcher-record')) wrapDispatcherPanelAction(backToProfile)
  try {
    const response = await adminRequest('/' + collection + '/' + encodeURIComponent(account.id) + '/activity')
    if (!response.ok) throw new Error('Activity request failed')
    const events = await response.json()
    if (!dialog.open || stamp !== overlayRevision) return
    const now = Date.now()
    const manilaDate = new Intl.DateTimeFormat('en-PH', {
      dateStyle: 'short', timeZone: 'Asia/Manila'
    })
    const today = manilaDate.format(now)
    const recentEvents = events.filter(event => {
      const recordedAt = Date.parse(event.created_at)
      return recordedAt <= now && manilaDate.format(recordedAt) === today
    })
    for (const event of recentEvents) {
      const entry = document.createElement('li')
      const icon = document.createElement('span')
      icon.className = 'dispatcher-timeline-icon'
      icon.setAttribute('aria-hidden', 'true')
      const picture = document.createElement('img')
      picture.alt = ''
      const action = event.action.split(' · Reason: ')[0]
      const symbol = /flag/i.test(action) ? 'flag' : /access|suspend|password/i.test(action) ? 'lock' : 'pencil-simple'
      icon.dataset.symbol = symbol
      picture.src = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/' + symbol + '-fill.svg'
      icon.append(picture)
      const content = document.createElement('div')
      const actor = document.createElement('strong')
      actor.textContent = event.admin_name || 'System'
      const timestamp = document.createElement('time')
      timestamp.textContent = new Date(event.created_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })
      content.append(actor, ' · ' + event.action, timestamp)
      entry.append(icon, content)
      entries.append(entry)
    }
    if (!recentEvents.length) entries.append(emptyState('No activity today', 'Today’s recorded events will appear here.', 'li'))
  } catch {
    if (dialog.open && stamp === overlayRevision) entries.textContent = 'Could not load activity. Close and try again.'
  }
}

async function unflagDispatcher() {
  const name = selectedDispatcher?.name
  if (await updateDispatcher({ operation: 'clearFlag' })) {
    showStatusDialog('success', 'Account unflagged', name)
  }
}

async function updateDispatcher(payload) {
  const dispatcher = selectedDispatcher
  if (!dispatcher?.id || updatingDispatcher) return false
  const stamp = overlayRevision
  updatingDispatcher = true
  dialog.inert = true
  showAuthMessage(dialog, '')
  try {
    const response = await adminRequest('/dispatchers/' + encodeURIComponent(dispatcher.id), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const result = await response.json().catch(() => ({}))
    if (!response.ok) {
      if (dialog.open && stamp === overlayRevision) {
        showAuthMessage(dialog, result.message || 'Could not update the dispatcher. Check your session.')
      }
      return false
    }
    Object.assign(dispatcher, result)
    const directoryRecord = dispatchers.find(row => row.id === dispatcher.id)
    if (directoryRecord) Object.assign(directoryRecord, result)
    if (payload.operation === 'edit' && stamp === overlayRevision) await saveDispatcherPhoto(dispatcher.id)
    delete draft['New permanent password']
    renderDispatchers()
    return dialog.open && stamp === overlayRevision
  } catch {
    if (dialog.open && stamp === overlayRevision) showAuthMessage(dialog, connectionMessage())
    return false
  } finally {
    updatingDispatcher = false
    dialog.inert = false
  }
}
async function loadAdminActivity(panel) {
  const columns = panel.querySelector('[data-name="Activity columns"]')
  const list = panel.querySelector('[data-name^="Activity rows · auto layout"]')
  if (!columns || !list) return
  const filters = panel.querySelector('[data-name="Activity filters"]')
  const search = filters?.querySelector('input[type="search"]')
  const footer = panel.querySelector('[data-name="Activity footer"]')
  const sampleBadge = panel.querySelector('[data-name="Activity heading"] [data-name="Pill"]')
  const exportButton = [...desktop.querySelectorAll('button, a')].find(el => el.textContent.trim() === 'Export log')
  for (const control of [footer, sampleBadge, exportButton]) {
    if (!control) continue
    control.inert = true
    control.style.visibility = 'hidden'
  }
  for (const child of [...(filters?.children || [])]) {
    if (!child.contains(search)) child.remove()
  }
  function selectFilter(label, options) {
    const select = document.createElement('select')
    select.className = 'request-filter-select'
    select.setAttribute('aria-label', label)
    for (const [value, text] of options) select.add(new Option(text, value))
    filters?.append(select)
    return select
  }
  const activityTypes = {
    admin: 'Admin sessions',
    dispatcher: 'Dispatcher account changes',
    'dispatcher-log': 'Dispatcher activity',
    resident: 'Resident account changes'
  }
  const source = selectFilter('Activity type', [
    ['', 'All activity types'], ['admin', 'Admin'], ['dispatcher-log', 'Dispatcher'],
    ['resident', 'Resident account changes']
  ])
  const range = selectFilter('Date range', [
    ['', 'All dates'], ['7', 'Last 7 days'], ['30', 'Last 30 days']
  ])
  if (search) {
    search.placeholder = 'Search admin, action, or account ID'
    search.setAttribute('aria-label', search.placeholder)
  }
  filters?.classList.toggle('activity-filters-light', light())
  list.classList.add('live-activity-rows')
  const activityHeadings = paragraphs(columns)
  activityHeadings[0].textContent = 'Date'
  activityHeadings[4].textContent = 'Time recorded'
  const activityBody = document.createElement('div')
  activityBody.className = 'live-activity-body'
  list.replaceChildren(columns, activityBody)
  addScrollMonth(list)
  list.classList.toggle('light', light())
  list.tabIndex = 0
  list.setAttribute('aria-label', 'Admin, dispatcher, and resident account activity')
  activityBody.textContent = 'Loading activity…'
  const date = new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium', timeZone: 'Asia/Manila'
  })
  const recordedTime = new Intl.DateTimeFormat('en-PH', {
    timeStyle: 'short', timeZone: 'Asia/Manila'
  })
  try {
    const response = await adminRequest('/activity')
    if (!response.ok) throw new Error('Activity unavailable')
    const events = await response.json()
    if (!panel.isConnected) return
    function draw() {
      const query = search?.value.trim().toLowerCase() || ''
      const rangeEnd = Date.now()
      const from = range.value ? rangeEnd - Number(range.value) * 86400000 : null
      const filtered = events.filter(event =>
        (!source.value || event.source === source.value || (source.value === 'admin' && event.source === 'dispatcher'))
        && (!from || (Date.parse(event.created_at) >= from && Date.parse(event.created_at) <= rangeEnd))
        && [event.admin_name, event.action, event.record].join(' ').toLowerCase().includes(query))
      if (exportButton) {
        exportButton.inert = false
        exportButton.style.visibility = ''
        exportButton.onclick = async click => {
          click.preventDefault()
          click.stopPropagation()
          exportButton.inert = true
          const appliedFilters = `Activity type: ${source.selectedOptions[0].text} | Dates: ${range.selectedOptions[0].text} | Search: ${query ? 'Applied' : 'None'}`
          try {
            const response = await adminRequest('/session')
            if (!response.ok) throw new Error('Session unavailable')
            const profile = await response.json()
            if (!profile.name) throw new Error('Admin name unavailable')
            if (panel.isConnected) showRequestsPreview(filtered, eventValues, {
              profile, cutoff: from, rangeEnd, appliedFilters,
              title: 'Brgy. Yakal activity log',
              reportType: 'Account activity',
              totalLabel: 'Total events',
              statusOf: event => activityTypes[event.source],
              columns: ['Date (PHT)', 'User', 'Activity', 'Change / Record', 'Time recorded (PHT)']
            })
          } catch {
            if (panel.isConnected) showAuthMessage(desktop, 'Could not generate the activity report. Please try again.')
          } finally {
            exportButton.inert = false
          }
        }
      }
      activityBody.replaceChildren()
      list.scrollTop = 0
      if (!filtered.length) activityBody.append(events.length ? emptyState('No matching activity', 'Try changing your search or filters.') : emptyState('No activity yet', 'Recorded account activity will appear here.'))
      for (const event of filtered) appendEvent(event)
    }
    search?.addEventListener('input', draw)
    source.addEventListener('change', draw)
    range.addEventListener('change', draw)
    draw()
    function eventValues(event) {
      return [
        event.created_at ? date.format(new Date(event.created_at)) : '—',
        [event.admin_name, activityRole(event)].filter(Boolean).join(' · '),
        event.action,
        event.record,
        event.created_at ? recordedTime.format(new Date(event.created_at)) : '—'
      ]
    }
    function activityRole(event) {
      if (event.source === 'dispatcher-log') return 'Dispatcher'
      if (['admin', 'dispatcher', 'resident'].includes(event.source)) return 'Admin'
      return ''
    }
    function appendEvent(event) {
      const row = document.createElement('div')
      row.className = 'live-activity-row'
      if (event.created_at) row.dataset.reportedAt = event.created_at
      for (const [index, value] of eventValues(event).entries()) {
        const cell = document.createElement('span')
        if (index !== 1) cell.textContent = value || '—'
        if (index === 2) {
          const action = (event.action || '').split(' · Reason: ')[0]
          if (/\b(?:restored|cleared|unflagged|created|signed in|resolved)\b/i.test(action)) cell.dataset.activityTone = 'positive'
          else if (/\b(?:deactivated|suspended|failed|rejected|denied)\b/i.test(action)) cell.dataset.activityTone = 'danger'
          else if (/\b(?:flagged|reset|referred)\b/i.test(action)) cell.dataset.activityTone = 'warning'
          else if (/\b(?:updated|edited|assigned|dispatched|received|reviewed)\b/i.test(action)) cell.dataset.activityTone = 'info'
        }
        if (index === 1) {
          const roleLabel = activityRole(event)
          const identity = document.createElement('span')
          identity.textContent = event.admin_name || '—'
          if (roleLabel) {
            const role = document.createElement('small')
            role.className = 'activity-user-role'
            role.textContent = roleLabel
            identity.append(role)
          }
          const actorId = event.actor_login_id || (event.source === 'admin' && /^SL-A-[0-9]{4}$/.test(event.record) ? event.record : null)
          const avatar = roleLabel === 'Admin' && actorId
            ? adminDirectoryAvatar(actorId)
            : dispatcherAvatar(roleLabel === 'Dispatcher' ? actorId : null)
          cell.classList.add('activity-user-cell')
          cell.append(avatar, identity)
        }
        row.append(cell)
      }
      activityBody.append(row)
    }
  } catch {
    activityBody.textContent = 'Could not load activity. Reopen Activity Log to try again.'
  }
}

async function loadResidentDirectory(panel) {
  const exportButton = [...desktop.querySelectorAll('button, a')].find(button => button.textContent.trim() === 'Export list')
  let exportPending = false
  exportButton?.setAttribute('aria-disabled', 'true')
  exportButton?.addEventListener('click', event => {
    if (exportButton.getAttribute('aria-disabled') !== 'true') return
    event.preventDefault()
    event.stopPropagation()
  })
  const tabs = panel.querySelector('[data-name="Account state tabs"]')
  const search = panel.querySelector('input[type="search"]')
  const footer = panel.querySelector('[data-name="Directory footer"]')
  const list = document.createElement('div')
  list.className = 'directory-records resident-live-records'
  list.classList.toggle('light', light())
  list.setAttribute('aria-live', 'polite')
  list.textContent = 'Loading resident accounts…'
  tabs?.replaceChildren()
  footer?.replaceChildren()
  panel.append(list)
  const formatDate = value => value
    ? new Date(value).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' }) : '—'
  const sortActiveResidentsFirst = rows => rows.sort((a, b) =>
    Number(b.account_status === 'active') - Number(a.account_status === 'active'))
  try {
    const response = await adminRequest('/residents')
    if (!response.ok) throw new Error('Residents unavailable')
    let residents = sortActiveResidentsFirst(await response.json())
    if (!panel.isConnected) return
    const filters = {
      All: () => true,
      Verified: row => row.is_mobile_verified,
      Flagged: row => Boolean(row.admin_flagged_at)
    }
    let active = /verified/.test(views[current]) ? 'Verified' : /flagged/.test(views[current]) ? 'Flagged' : 'All'
    let page = 1
    tabs?.classList.add('live-request-tabs', 'resident-live-tabs')
    tabs?.classList.toggle('light', light())
    for (const [label, predicate] of Object.entries(filters)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.filter = label
      button.textContent = label + ' ' + residents.filter(predicate).length
      button.onclick = () => { active = label; page = 1; draw() }
      tabs?.append(button)
    }
    search?.addEventListener('input', () => { page = 1; draw() })
    function draw() {
      const query = search?.value.trim().toLowerCase() || ''
      const matches = residents.filter(row => filters[active](row)
        && [row.name, row.mobile_number].join(' ').toLowerCase().includes(query))
      const pages = Math.ceil(matches.length / directoryPageSize)
      page = Math.min(page, Math.max(1, pages))
      const visible = matches.slice((page - 1) * directoryPageSize, page * directoryPageSize)
      if (exportButton) {
        exportButton.setAttribute('aria-disabled', 'false')
        exportButton.onclick = async event => {
          event.preventDefault()
          event.stopPropagation()
          if (exportPending) return
          exportPending = true
          const appliedFilters = `Account filter: ${active} | Search: ${query ? 'Applied' : 'None'}`
          try {
            const response = await adminRequest('/session')
            if (!response.ok) throw new Error('Session unavailable')
            const profile = await response.json()
            if (!profile.name) throw new Error('Admin name unavailable')
            if (!panel.isConnected) return
            showRequestsPreview(matches, resident => [
              resident.name,
              resident.mobile_number ? '•••••••' + resident.mobile_number.slice(-4) : '—',
              formatDate(resident.created_at),
              resident.is_mobile_verified ? 'Verified' : 'Unverified',
              resident.account_status,
              resident.admin_flagged_at ? 'Flagged' : '—',
              resident.report_count
            ], {
              profile, appliedFilters,
              title: 'Brgy. Yakal resident accounts',
              reportType: 'Resident accounts',
              totalLabel: 'Total accounts',
              statusOf: resident => resident.account_status,
              columns: ['Resident', 'Mobile number', 'Registered', 'Phone OTP', 'Account status', 'Review flag', 'Yakal reports']
            })
          } catch {
            if (panel.isConnected) showAuthMessage(desktop, 'Could not generate the resident report. Please try again.')
          } finally {
            exportPending = false
          }
        }
      }
      for (const button of tabs?.children || []) {
        button.setAttribute('aria-pressed', String(button.dataset.filter === active))
        const label = button.dataset.filter
        button.textContent = label + ' ' + residents.filter(filters[label]).length
      }
      for (const label of paragraphs(panel.querySelector('[data-name="Directory heading"]') || panel)) {
        if (/^\d+ shown$/.test(label.textContent.trim())) label.textContent = visible.length + ' shown'
      }
      list.replaceChildren()
      if (!visible.length) list.append(emptyState('No matching resident accounts', 'Try a different name, number, or filter.'))
      for (const resident of visible) {
        const row = document.createElement('div')
        row.className = 'resident-live-row'
        for (const value of [resident.name, formatDate(resident.created_at),
          resident.is_mobile_verified ? 'Verified' : 'Unverified',
          resident.account_status + (resident.admin_flagged_at ? ' · Flagged' : ''), resident.report_count]) {
          const cell = document.createElement('span')
          cell.textContent = value ?? '—'
          row.append(cell)
        }
        const nameCell = row.firstElementChild
        const identity = document.createElement('div')
        identity.className = 'dispatcher-directory-identity'
        nameCell.replaceWith(identity)
        const residentText = document.createElement('div')
        residentText.className = 'resident-directory-name'
        const residentName = document.createElement('span')
        residentName.textContent = resident.name
        const residentPhone = document.createElement('span')
        residentPhone.textContent = resident.mobile_number || '—'
        residentText.append(residentName, residentPhone)
        identity.append(residentAvatar(resident.id, resident.has_photo, resident.photo_updated_at), residentText)
        row.children[3].dataset.residentAccountStatus = resident.account_status?.toLowerCase() || 'unknown'
        row.tabIndex = 0
        row.setAttribute('role', 'button')
        row.setAttribute('aria-label', 'View profile for ' + resident.name)
        row.onclick = () => showResidentRecord(resident, formatDate, draw)
        list.append(row)
      }
      renderDirectoryPager(footer, page, pages, 'Resident account pages', next => { page = next; draw() })
    }
    draw()
    let residentRosterPollTimer = setInterval(async () => {
      if (!panel.isConnected) {
        clearInterval(residentRosterPollTimer)
        return
      }
      if (document.hidden || dialog.open || panel.getClientRects().length === 0) return
      try {
        const response = await adminRequest('/residents')
        if (!response.ok) return
        const latest = sortActiveResidentsFirst(await response.json())
        const changed = latest.length !== residents.length || latest.some((row, index) => {
          const previous = residents[index]
          return !previous || row.id !== previous.id || row.has_photo !== previous.has_photo
            || String(row.photo_updated_at || '') !== String(previous.photo_updated_at || '')
            || row.admin_flagged_at !== previous.admin_flagged_at || row.account_status !== previous.account_status
        })
        if (panel.isConnected && changed) {
          residents = latest
          draw()
        }
      } catch { /* retry on the next refresh */ }
    }, 10000)
  } catch {
    list.textContent = 'Could not load resident accounts. Reopen Resident Accounts to try again.'
  }
}

function renderDirectoryPager(footer, page, pages, ariaLabel, goToPage) {
  footer?.querySelector('.directory-pages')?.remove()
  if (!footer || pages < 2) return
  const nav = document.createElement('nav')
  nav.className = 'directory-pages'
  nav.setAttribute('aria-label', ariaLabel)
  function jump(target) {
    goToPage(target)
    footer.querySelector('[aria-current="page"]')?.focus()
  }
  for (const [label, target, title] of [
    ['‹', page - 1, 'Previous page'],
    [String(page), page, 'Current page'],
    ['of'],
    [String(pages), pages, 'Last page'],
    ['›', page + 1, 'Next page']
  ]) {
    if (target === undefined) {
      const separator = document.createElement('span')
      separator.textContent = label
      nav.append(separator)
      continue
    }
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.setAttribute('aria-label', title)
    button.disabled = target < 1 || target > pages
    if (title === 'Current page') button.setAttribute('aria-current', 'page')
    button.onclick = () => {
      if (title === 'Current page') editPage()
      else if (target !== page) jump(target)
    }
    nav.append(button)
  }
  const pageLabel = document.createElement('button')
  pageLabel.type = 'button'
  pageLabel.className = 'directory-page-jump'
  pageLabel.textContent = `Page ${page} of ${pages}`
  pageLabel.title = 'Type a page number'
  pageLabel.onclick = editPage
  nav.append(pageLabel)
  function editPage() {
    const existing = nav.querySelector('input')
    if (existing) { existing.focus(); return }
    const form = document.createElement('form')
    form.className = 'directory-page-editor'
    const input = document.createElement('input')
    input.type = 'number'
    input.min = '1'
    input.max = String(pages)
    input.required = true
    input.value = String(page)
    input.setAttribute('aria-label', `Page number, 1 to ${pages}`)
    const submit = document.createElement('button')
    submit.textContent = 'Go'
    function cancel() {
      form.replaceWith(pageLabel)
      pageLabel.focus()
    }
    form.onsubmit = event => {
      event.preventDefault()
      if (!input.reportValidity()) return
      if (input.valueAsNumber === page) cancel()
      else jump(input.valueAsNumber)
    }
    form.onkeydown = event => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      cancel()
    }
    form.append(input, submit)
    pageLabel.replaceWith(form)
    input.focus()
    input.select()
  }
  footer.append(nav)
}

function confirmResidentReview(resident, refreshRows) {
  const stamp = ++overlayRevision
  const clearing = Boolean(resident.admin_flagged_at)
  dialog.classList.remove('anchored-action-menu')
  Object.assign(dialog.style, { width: '440px', height: 'auto', inset: '', margin: '' })
  const form = document.createElement('form')
  form.className = 'dispatcher-activity-card request-detail-card'
  form.classList.toggle('light', light())
  const title = document.createElement('h2')
  title.textContent = clearing ? 'Clear review flag?' : 'Flag for review'
  const name = document.createElement('p')
  name.textContent = resident.name
  form.append(title, name)
  const reason = document.createElement('textarea')
  if (!clearing) {
    const label = document.createElement('label')
    label.textContent = 'Review reason'
    label.className = 'resident-review-reason'
    reason.required = true
    reason.maxLength = 300
    reason.rows = 3
    label.append(reason)
    form.append(label)
  }
  const message = document.createElement('p')
  message.setAttribute('role', 'status')
  const actions = document.createElement('div')
  actions.className = 'request-export-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.onclick = () => dialog.close()
  const save = document.createElement('button')
  save.type = 'submit'
  save.textContent = clearing ? 'Clear flag' : 'Flag account'
  actions.append(cancel, save)
  form.append(message, actions)
  styleConfirmation(form, !clearing)
  form.onsubmit = async event => {
    event.preventDefault()
    if (save.disabled) return
    save.disabled = cancel.disabled = true
    try {
      const response = await adminRequest('/residents/' + encodeURIComponent(resident.id) + '/review', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation: clearing ? 'clear' : 'flag', reason: reason.value.trim() })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'Could not update the review flag.')
      Object.assign(resident, result)
      refreshRows()
      if (!dialog.open || stamp !== overlayRevision) return
      showStatusDialog('success', clearing ? 'Flag cleared' : 'Account flagged', resident.name)
    } catch (error) {
      message.textContent = error.message
    } finally {
      save.disabled = cancel.disabled = false
    }
  }
  dialog.replaceChildren(form)
  if (clearing) cancel.focus()
  else reason.focus()
}

function confirmResidentAccess(resident, restoring, refreshRows) {
  const stamp = ++overlayRevision
  dialog.classList.remove('anchored-action-menu')
  Object.assign(dialog.style, { width: '440px', height: 'auto', inset: '', margin: '' })
  const card = document.createElement('div')
  card.className = 'dispatcher-activity-card'
  card.classList.toggle('light', light())
  const title = document.createElement('h2')
  title.textContent = restoring ? 'Restore access?' : 'Deactivate account?'
  const message = document.createElement('p')
  message.textContent = restoring
    ? resident.name + ' will be able to sign in again.'
    : resident.name + ' will be blocked from signing in. Their reports will remain available.'
  message.setAttribute('aria-live', 'polite')
  const actions = document.createElement('div')
  actions.className = 'request-export-actions'
  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.textContent = 'Cancel'
  cancel.onclick = () => dialog.close()
  const confirm = document.createElement('button')
  confirm.type = 'button'
  confirm.textContent = restoring ? 'Restore access' : 'Deactivate account'
  confirm.onclick = async () => {
    confirm.disabled = cancel.disabled = true
    try {
      const response = await adminRequest('/residents/' + encodeURIComponent(resident.id) + '/access', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation: restoring ? 'restore' : 'deactivate' })
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'Could not update resident access.')
      resident.account_status = result.account_status
      refreshRows()
      if (!dialog.open || stamp !== overlayRevision) return
      showStatusDialog('success', restoring ? 'Access restored' : 'Account deactivated', resident.name)
    } catch (error) {
      if (dialog.open && stamp === overlayRevision) message.textContent = error.message
    } finally {
      confirm.disabled = cancel.disabled = false
    }
  }
  actions.append(cancel, confirm)
  card.append(title, message, actions)
  styleConfirmation(card, !restoring)
  dialog.replaceChildren(card)
}

function showResidentRecord(resident, formatDate, refreshRows) {
  ++overlayRevision
  dialog.classList.remove('anchored-action-menu', 'centered-feedback', 'frame-feedback', 'viewport-filter-menu')
  Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
  const card = document.createElement('div')
  card.className = 'dispatcher-profile-panel'
  card.innerHTML = '<header><button type="button" aria-label="Back to Resident Accounts"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2>Profile</h2></header>'
  const close = card.querySelector('button')
  close.onclick = () => dialog.close()
  const summary = document.createElement('div')
  summary.className = 'dispatcher-profile-summary'
  const title = document.createElement('h3')
  title.textContent = resident.name
  summary.append(residentAvatar(resident.id, resident.has_photo, resident.photo_updated_at), title)
  const details = document.createElement('dl')
  for (const [label, value] of [
    ['Mobile number', resident.mobile_number], ['Registered', formatDate(resident.created_at)],
    ['Phone OTP', resident.is_mobile_verified ? 'Verified' : 'Unverified'],
    ['Account status', resident.account_status], ['Yakal reports', resident.report_count],
    ...(resident.admin_flagged_at ? [
      ['Review reason', resident.admin_review_reason],
      ['Flagged by', resident.admin_review_by],
      ['Flagged on (PHT)', new Date(resident.admin_flagged_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })]
    ] : [])
  ]) {
    const term = document.createElement('dt')
    const detail = document.createElement('dd')
    term.textContent = label
    detail.textContent = value ?? '—'
    if (label === 'Account status') detail.dataset.residentStatus = value?.toLowerCase()
    details.append(term, detail)
  }
  const actions = document.createElement('div')
  actions.className = 'dispatcher-profile-actions resident-profile-actions'
  function addAction(label, handler, symbol, tone) {
    const button = document.createElement('button')
    button.type = 'button'
    const icon = document.createElement('img')
    icon.alt = ''
    icon.src = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/' + symbol + '-fill.svg'
    const text = document.createElement('span')
    text.textContent = label
    const chevron = document.createElement('span')
    chevron.setAttribute('aria-hidden', 'true')
    chevron.textContent = '›'
    button.append(icon, text, chevron)
    if (tone) button.dataset.tone = tone
    button.onclick = handler
    actions.append(button)
  }
  addAction('View Recent Logs', () => showAccountActivity(resident, 'residents',
    () => showResidentRecord(resident, formatDate, refreshRows)), 'clock-counter-clockwise')
  addAction(resident.admin_flagged_at ? 'Clear flag' : 'Flag for review',
    () => confirmResidentReview(resident, refreshRows), 'flag', resident.admin_flagged_at ? 'positive' : 'warning')
  if (['active', 'deactivated'].includes(resident.account_status)) {
    const restoring = resident.account_status === 'deactivated'
    addAction(restoring ? 'Restore access' : 'Deactivate account',
      () => confirmResidentAccess(resident, restoring, refreshRows), restoring ? 'lock-open' : 'lock', restoring ? 'positive' : 'danger')
  }
  card.append(summary, details, actions)
  dialog.replaceChildren(card)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  close.focus()
}

function addScrollMonth(list) {
  const badge = document.createElement('span')
  badge.className = 'scroll-month-badge'
  badge.hidden = true
  badge.setAttribute('aria-hidden', 'true')
  list.before(badge)
  const format = new Intl.DateTimeFormat('en-PH', { month: 'long', year: 'numeric', timeZone: 'Asia/Manila' })
  let hideTimer
  list.addEventListener('scroll', () => {
    const bounds = list.getBoundingClientRect()
    const records = list.querySelector('.live-activity-body') || list
    const header = list.querySelector('[data-name="Activity columns"]')
    const visibleTop = header?.getBoundingClientRect().bottom ?? bounds.top
    const first = [...records.children].find(row => {
      const rect = row.getBoundingClientRect()
      return rect.bottom > visibleTop && rect.top < bounds.bottom
    })
    const date = Date.parse(first?.dataset.reportedAt)
    badge.hidden = !Number.isFinite(date)
    if (badge.hidden) return
    badge.textContent = format.format(date)
    clearTimeout(hideTimer)
    hideTimer = setTimeout(() => { badge.hidden = true }, 1100)
  }, { passive: true })
}

async function loadNeedsAttention(tabs) {
  const list = tabs.parentElement.querySelector('[data-name="Report list"]')
  if (!list) return
  const screen = tabs.closest('[data-name^="SagipLokal · Admin Dashboard"]') || desktop
  const reportMetrics = Object.fromEntries(
    ['Pending / unassigned', 'Active cases', 'Urgent cases'].map(label => [
      label, screen.querySelector(`[data-name="Metric · ${label}"]`)
    ])
  )
  function setMetric(label, count, detail) {
    const metric = reportMetrics[label]
    if (!metric) return
    const [, value, subtitle] = paragraphs(metric)
    if (value) value.textContent = count
    if (subtitle) subtitle.textContent = detail
  }
  for (const label of Object.keys(reportMetrics)) setMetric(label, '—', 'Loading reports…')
  const isLight = light()
  const initial = /-urgent/.test(views[current]) ? 1 : /-unassigned/.test(views[current]) ? 2 : 0
  const labels = ['All', 'Urgent', 'Unassigned']
  const pill = document.createElement('span')
  pill.className = 'attention-live-pill'
  pill.setAttribute('aria-hidden', 'true')
  tabs.classList.add('attention-live-tabs')
  tabs.classList.toggle('attention-light', isLight)
  tabs.replaceChildren(pill)
  list.classList.add('attention-live-list')
  addScrollMonth(list)
  list.classList.toggle('attention-light', isLight)
  list.textContent = 'Loading reports…'
  const buttons = labels.map(label => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.disabled = true
    tabs.append(button)
    return button
  })
  const urgent = isUrgentRequest
  try {
    const response = await adminRequest('/requests')
    if (!response.ok) throw new Error('Requests unavailable')
    const reports = await response.json()
    if (!tabs.isConnected) return
    const open = reports.filter(report => !/^(resolved|closed|escalated|out of scope|rejected|cancelled|canceled)$/i.test(report.status?.trim() || ''))
    const groups = [
      open.filter(report => urgent(report) || !report.assignee),
      open.filter(urgent),
      open.filter(report => !report.assignee)
    ]
    const pending = open.filter(report => !report.assignee || pendingRequestStatus(report))
    setMetric('Pending / unassigned', pending.length, groups[2].length + ' need dispatcher assignment')
    setMetric('Active cases', open.length, 'Open community reports')
    setMetric('Urgent cases', groups[1].length, 'Open reports marked urgent')
    function draw(index) {
      pill.style.setProperty('--attention-index', index)
      buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)))
      list.replaceChildren()
      list.scrollTop = 0
      if (!groups[index].length) list.append(emptyState('No reports in this category', 'Reports that need attention will appear here.'))
      for (const report of groups[index]) {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = 'attention-live-row'
        if (report.created_at) row.dataset.reportedAt = report.created_at
        row.classList.toggle('attention-urgent', urgent(report))
        const main = document.createElement('span')
        const title = document.createElement('strong')
        title.textContent = report.category_other || report.category || report.report_type || 'Community report'
        const detail = document.createElement('span')
        detail.textContent = [report.reference, report.address || report.barangay].filter(Boolean).join(' · ')
        main.append(title, detail)
        const badges = document.createElement('span')
        badges.className = 'attention-live-badges'
        for (const value of [report.urgency, report.status]) {
          if (!value) continue
          const badge = document.createElement('span')
          badge.textContent = value
          badges.append(badge)
        }
        row.append(main, badges)
        row.onclick = () => showRequestDetails(report.reference)
        list.append(row)
      }
    }
    buttons.forEach((button, index) => {
      button.textContent = labels[index] + ' ' + groups[index].length
      button.disabled = false
      button.onclick = () => draw(index)
    })
    draw(initial)
  } catch {
    list.textContent = 'Could not load reports. Reopen Dashboard to try again.'
    for (const label of Object.keys(reportMetrics)) setMetric(label, '—', 'Reports unavailable')
  }
}

function isUrgentRequest(report) {
  return /^(urgent|critical|high|high priority|very urgent)$/i.test(report.urgency?.trim() || '')
}

function pendingRequestStatus(report) {
  return /^(submitted|received|reviewed|under review|pending)$/i.test(report.status?.trim() || '')
}

async function loadAdminRequests(panel) {
  const download = [...desktop.querySelectorAll('button')].find(button => button.textContent.trim() === 'Download report')
  if (download) download.disabled = true
  const list = document.createElement('div')
  list.className = 'admin-request-records'
  list.classList.toggle('light', light())
  list.setAttribute('aria-label', 'Community reports')
  list.tabIndex = 0
  list.textContent = 'Loading requests…'
  const filters = panel.querySelector('[data-name="Request filters"]')
  const tabs = panel.querySelector('[data-name="Status tabs"]')
  const footer = panel.querySelector('[data-name="Requests footer"]')
  const search = filters?.querySelector('input[type="search"]')
  for (const child of [...(filters?.children || [])]) {
    if (!child.contains(search)) child.remove()
  }
  tabs?.replaceChildren()
  footer?.replaceChildren()
  panel.append(list)
  addScrollMonth(list)
  try {
    const response = await adminRequest('/requests')
    if (!response.ok) throw new Error('Request list unavailable')
    const reports = await response.json()
    if (!list.isConnected) return
    let page = 1
    let active = 'All'
    const statuses = {
      All: () => true,
      Pending: pendingRequestStatus,
      Assigned: r => /^(assigned|dispatched)$/i.test(r.status?.trim()),
      'In progress': r => /^(in progress|en route|on[- ]site)$/i.test(r.status?.trim()),
      Resolved: r => /^resolved$/i.test(r.status?.trim()),
      Closed: r => /^closed$/i.test(r.status?.trim()),
      Escalated: r => /^escalated$/i.test(r.status?.trim()),
      'Out of scope': r => /^out of scope$/i.test(r.status?.trim())
    }
    const knownStatuses = Object.values(statuses).slice(1)
    const isOther = report => !knownStatuses.some(matches => matches(report))
    if (reports.some(isOther)) statuses.Other = isOther
    const categoryName = r => r.category || r.report_type || 'Other'
    function select(label, options) {
      const input = document.createElement('select')
      input.setAttribute('aria-label', label)
      input.className = 'request-filter-select'
      for (const [value, title] of options) input.add(new Option(title, value))
      input.addEventListener('change', resetPage)
      filters?.append(input)
      return input
    }
    const category = select('Complaint type', [['', 'All complaint types'],
      ...[...new Set(reports.map(categoryName))].sort().map(value => [value, value])])
    const severityKey = report => report.urgency?.trim().toLowerCase() || 'unspecified'
    const severityOptions = new Map(reports.map(report => [
      severityKey(report), report.urgency?.trim() || 'Unspecified'
    ]))
    const severity = select('Severity', [['', 'All severities'],
      ...[...severityOptions].sort((a, b) => a[1].localeCompare(b[1]))])
    const date = select('Date range', [['', 'All dates'], ['7', 'Last 7 days'], ['30', 'Last 30 days']])
    function resetPage() { page = 1; draw() }
    search?.addEventListener('input', resetPage)
    tabs?.classList.add('live-request-tabs')
    for (const label of Object.keys(statuses)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.dataset.filter = label
      button.onclick = () => { active = label; resetPage() }
      tabs?.append(button)
    }
    function draw() {
      const query = search?.value.trim().toLocaleLowerCase() || ''
      const rangeEnd = Date.now()
      const cutoff = date.value ? rangeEnd - Number(date.value) * 86400000 : null
      const filtered = reports.filter(r => (!category.value || categoryName(r) === category.value)
        && (!severity.value || severityKey(r) === severity.value)
        && (!cutoff || (Date.parse(r.created_at) >= cutoff && Date.parse(r.created_at) <= rangeEnd))
        && [r.reference, r.category, r.category_other, r.report_type, r.resident, r.address, r.assignee]
          .join(' ').toLocaleLowerCase().includes(query))
      for (const button of tabs?.children || []) {
        const label = button.dataset.filter
        button.textContent = label + ' ' + filtered.filter(statuses[label]).length
      }
      const matches = filtered.filter(statuses[active])
      if (download) {
        download.disabled = false
        download.onclick = async event => {
          event.stopPropagation()
          if (download.disabled) return
          download.disabled = true
          const context = {
            cutoff, rangeEnd, status: active, complaintType: category.selectedOptions[0].text,
            severity: severity.selectedOptions[0].text,
            dateRange: date.selectedOptions[0].text, search: search?.value.trim()
          }
          try {
            const response = await adminRequest('/session')
            if (!response.ok) throw new Error('Session unavailable')
            const profile = await response.json()
            if (!profile.name) throw new Error('Admin name unavailable')
            if (panel.isConnected) showRequestsPreview(matches, reportExportValues, { ...context, profile })
          } catch {
            if (panel.isConnected) showAuthMessage(desktop, 'Could not generate the report. Please try again.')
          } finally {
            download.disabled = false
          }
        }
      }
      for (const button of tabs?.children || []) button.setAttribute('aria-pressed', String(button.dataset.filter === active))
      list.replaceChildren()
      if (!matches.length) list.append(emptyState('No matching reports', 'Try changing your search or filters.'))
      const totalPages = Math.ceil(matches.length / directoryPageSize)
      renderDirectoryPager(footer, page, totalPages, 'Request pages', next => { page = next; draw() })
      for (const report of matches.slice((page - 1) * directoryPageSize, page * directoryPageSize)) appendReport(report)
    }
    draw()
    function reportValues(report) {
      const complaint = report.category_other || report.category || report.report_type
      return [
        report.reference, [complaint, report.resident].filter(Boolean).join(' · '),
        [report.address, report.barangay].filter(Boolean).join(', '),
        report.created_at && new Date(report.created_at).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila' }),
        report.assignee || (['Resolved', 'Closed', 'Escalated', 'Out of Scope'].includes(report.status) ? '—' : 'Unassigned'),
        report.urgency, report.status
      ]
    }
    function reportExportValues(report) {
      const [reference, , location, , assignee, severity, status] = reportValues(report)
      const complaint = report.category_other || report.category || report.report_type
      const reported = report.created_at && new Date(report.created_at).toLocaleString('en-PH', {
        dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Manila'
      })
      return [reference, complaint, report.resident, location, reported, assignee, severity, status]
    }
    function appendReport(report) {
      const row = document.createElement('button')
      row.type = 'button'
      row.onclick = () => showRequestDetails(report.reference)
      row.className = 'admin-request-row'
      row.classList.toggle('attention-urgent', isUrgentRequest(report))
      if (report.created_at) row.dataset.reportedAt = report.created_at
      for (const value of reportValues(report)) {
        const cell = document.createElement('span')
        cell.textContent = value || '—'
        cell.title = cell.textContent
        row.append(cell)
      }
      row.lastElementChild.dataset.requestStatus = report.status?.trim().toLowerCase() || ''
      list.append(row)
    }
  } catch {
    list.textContent = 'Could not load requests. Reopen Requests to try again.'
  }
}

function showRequestsPreview(reports, reportValues, context) {
  ++overlayRevision
  dialog.classList.remove('anchored-action-menu', 'centered-feedback', 'frame-feedback', 'viewport-filter-menu')
  Object.assign(dialog.style, { width: '1000px', height: 'auto', inset: '', margin: '' })
  const card = document.createElement('div')
  card.className = 'dispatcher-activity-card request-export-card'
  card.classList.toggle('light', light())
  const title = document.createElement('h2')
  title.textContent = context.title || 'Brgy. Yakal community reports'
  const logo = document.createElement('img')
  logo.className = 'request-export-logo'
  logo.src = 'assets/0639bd0d-e545-4271-8162-a82500708d42.png'
  logo.alt = 'SagipLokal'
  const header = document.createElement('header')
  header.className = 'request-export-heading request-export-document-header'
  const organization = context.profile.reportOrganization
  const identity = document.createElement('div')
  for (const text of [organization.name, organization.address, organization.contact, 'SagipLokal Admin System']) {
    if (!text) continue
    const line = document.createElement('p')
    line.textContent = text
    identity.append(line)
  }
  const brand = document.createElement('div')
  brand.className = 'request-export-heading'
  brand.append(logo, identity)
  header.append(brand, title)
  const formatTime = value => new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila'
  }).format(value)
  const generatedAt = formatTime(Date.now())
  const headerTime = document.createElement('p')
  headerTime.className = 'request-export-header-time'
  headerTime.textContent = generatedAt + ' PHT'
  brand.append(headerTime)
  const info = document.createElement('dl')
  info.className = 'request-export-info'
  for (const [label, value] of [
    ['Report type', context.reportType || 'Community complaints'],
    ['Reporting period (PHT)', context.cutoff
      ? formatTime(context.cutoff) + ' – ' + formatTime(context.rangeEnd) : 'All dates'],
    ['Generated (PHT)', generatedAt],
    ['Generated by', context.profile.name],
    ['Applied filters', context.appliedFilters ?? `Status: ${context.status} | Complaint type: ${context.complaintType} | Severity: ${context.severity} | Dates: ${context.dateRange} | Search: ${context.search || 'None'}`]
  ]) {
    const term = document.createElement('dt')
    const detail = document.createElement('dd')
    if (label === 'Generated (PHT)') {
      term.className = detail.className = 'request-export-generated-info'
    }
    term.textContent = label
    detail.textContent = value
    info.append(term, detail)
  }
  const summaryTitle = document.createElement('h3')
  summaryTitle.textContent = 'Executive summary'
  const summary = document.createElement('p')
  const counts = new Map()
  for (const report of reports) {
    const status = (context.statusOf ? context.statusOf(report) : report.status) || 'Unknown'
    counts.set(status, (counts.get(status) || 0) + 1)
  }
  summary.textContent = [`${context.totalLabel || 'Total reports'}: ${reports.length}`,
    ...[...counts].map(([status, count]) => status + ': ' + count)].join(' | ')
  const table = document.createElement('table')
  table.classList.add(context.columns ? 'custom-export-columns' : 'community-report-export')
  const headings = table.createTHead().insertRow()
  for (const label of context.columns || ['Reference', 'Complaint', 'Resident', 'Location', 'Reported (PHT)', 'Assigned dispatcher', 'Severity', 'Status']) {
    const heading = document.createElement('th')
    heading.scope = 'col'
    heading.textContent = label
    headings.append(heading)
  }
  const body = table.createTBody()
  for (const report of reports) {
    const row = body.insertRow()
    for (const value of reportValues(report)) row.insertCell().textContent = value ?? '—'
  }
  const empty = document.createElement('p')
  empty.textContent = 'No records found'
  const actions = document.createElement('div')
  actions.className = 'request-export-actions'
  for (const [label, action] of [['Close', () => dialog.close()], ['Print / Save as PDF', () => window.print()]]) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.onclick = action
    actions.append(button)
  }
  card.append(header, info, summaryTitle, summary, reports.length ? table : empty, actions)
  dialog.replaceChildren(card)
  if (!dialog.open) dialog.showModal()
}

async function showRequestDetails(reference) {
  const stamp = ++overlayRevision
  dialog.classList.remove('anchored-action-menu', 'centered-feedback', 'frame-feedback', 'viewport-filter-menu')
  Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
  const panel = document.createElement('section')
  panel.className = 'dispatcher-profile-panel request-profile-panel'
  panel.innerHTML = `
    <header><button type="button" aria-label="Back to Requests"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2>Request profile</h2></header>
    <div class="request-submitter-card" aria-live="polite">Loading request…</div>
    <section class="request-profile-section"><h3>Report details</h3><dl class="request-profile-fields"></dl></section>
    <section class="request-profile-section"><h3>Status history</h3><ul class="request-profile-history"></ul></section>`
  panel.querySelector('header h2').textContent = 'Request · ' + reference
  panel.querySelector('header button').onclick = () => dialog.close()
  const submitter = panel.querySelector('.request-submitter-card')
  const fields = panel.querySelector('.request-profile-fields')
  const history = panel.querySelector('.request-profile-history')
  dialog.replaceChildren(panel)
  if (!dialog.open) dialog.showModal()
  const time = value => new Date(value).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })
  try {
    const response = await adminRequest('/requests/' + encodeURIComponent(reference))
    if (!dialog.open || stamp !== overlayRevision || !panel.isConnected) return
    if (!response.ok) {
      submitter.textContent = response.status === 404 ? 'Report no longer available.' : 'Could not load this report.'
      return
    }
    const report = await response.json()
    if (!dialog.open || stamp !== overlayRevision) return
    for (const [label, value] of [
      ['Complaint', report.category_other || report.category || report.report_type],
      ['Description', report.description],
      ['Location', [report.address, report.barangay].filter(Boolean).join(', ')],
      ['Reported', report.created_at && time(report.created_at)],
      ['Status', report.status],
      ['Assigned Dispatch ID', report.assignee || (['Resolved', 'Closed', 'Escalated', 'Out of Scope'].includes(report.status)
        ? 'No active assignment' : 'Unassigned')]
    ]) {
      const term = document.createElement('dt')
      term.textContent = label
      const detail = document.createElement('dd')
      detail.textContent = value || '—'
      if (label === 'Status') detail.dataset.requestStatus = String(value || '').toLowerCase()
      if (label === 'Description') {
        term.className = 'request-description-label'
        detail.className = 'request-detail-description'
      }
      fields.append(term, detail)
    }
    const resident = report.resident_profile || {}
    const identity = document.createElement('div')
    identity.className = 'request-submitter-identity'
    identity.append(residentAvatar(resident.id, resident.has_photo, resident.photo_updated_at))
    const identityText = document.createElement('div')
    const residentName = document.createElement('strong')
    residentName.className = 'request-resident-name'
    residentName.textContent = resident.name || report.resident || 'Unknown resident'
    const caption = document.createElement('span')
    caption.textContent = resident.id ? 'Resident · ' + resident.id : 'Resident profile not linked'
    identityText.append(residentName, caption)
    identity.append(identityText)
    submitter.replaceChildren()
    const submitterTitle = document.createElement('h3')
    submitterTitle.textContent = 'Submitted by'
    submitter.append(submitterTitle, identity)
    const residentDetails = document.createElement('dl')
    const profileRows = resident.id
      ? [
          ['Mobile number', resident.mobile_number],
          ['Phone OTP', resident.is_mobile_verified ? 'Verified' : 'Unverified'],
          ['Account status', resident.account_status],
          ['Registered', resident.created_at && time(resident.created_at)]
        ]
      : [['Report contact', report.contact]]
    for (const [label, value] of profileRows) {
      if (!value) continue
      const term = document.createElement('dt')
      const detail = document.createElement('dd')
      term.textContent = label
      detail.textContent = value
      if (label === 'Account status') detail.dataset.residentStatus = String(value).toLowerCase()
      residentDetails.append(term, detail)
    }
    if (residentDetails.children.length) submitter.append(residentDetails)
    for (const event of report.history || []) {
      const entry = document.createElement('li')
      entry.textContent = event.status + (event.created_at ? ' · ' + time(event.created_at) : '')
      history.append(entry)
    }
    if (!history.children.length) {
      const empty = document.createElement('li')
      empty.append(emptyState('No status changes yet', 'Updates to this report will appear here.'))
      history.append(empty)
    }
  } catch {
    if (dialog.open && stamp === overlayRevision) submitter.textContent = 'Could not load this report. Please try again.'
  }
}

function renderDispatchers() {
  const panel = desktop.querySelector('[data-name="Dispatcher directory"]')
  if (!panel) return
  const idHeading = panel.querySelector('[data-name="Column · ROLE"] p')
  if (idHeading) idHeading.textContent = 'DISPATCH ID'
  panel.querySelector('.directory-records')?.remove()
  const term = desktop.querySelector('input[type=search]')?.value.trim().toLowerCase() || ''
  const filters = {
    All: () => true,
    Online: row => row.status === 'Online',
    Suspended: row => row.status === 'Suspended',
    Flagged: row => Boolean(row.flagged_at)
  }
  const matches = dispatchers.filter(row =>
    filters[dispatcherFilter](row)
    && [row.name, row.email, row.id].join(' ').toLowerCase().includes(term))
    .sort((a, b) => Number(b.status === 'Online') - Number(a.status === 'Online')
      || a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: 'base' }))
  const pageSize = directoryPageSize
  const pageCount = Math.ceil(matches.length / pageSize)
  dispatcherPage = Math.min(dispatcherPage, Math.max(1, pageCount))
  const start = (dispatcherPage - 1) * pageSize
  const records = matches.slice(start, start + pageSize)
  const tabs = panel.querySelector('[data-name="Dispatcher status tabs"]')
  if (tabs) {
    tabs.replaceChildren()
    for (const [label, includes] of Object.entries(filters)) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'dispatcher-flag-tab directory-filter'
      button.textContent = label + ' ' + dispatchers.filter(includes).length
      button.setAttribute('aria-pressed', String(dispatcherFilter === label))
      button.onclick = () => {
        dispatcherFilter = label
        dispatcherPage = 1
        renderDispatchers()
        tabs.children[Object.keys(filters).indexOf(label)]?.focus()
      }
      tabs.append(button)
    }
  }
  const footer = panel.querySelector('[data-name="Directory footer"]')
  for (const oldPages of footer?.querySelectorAll('[data-name*="pagination" i]') || []) {
    oldPages.hidden = true
    oldPages.style.display = 'none'
  }
  renderDirectoryPager(footer, dispatcherPage, pageCount, 'Dispatcher pages', next => {
    dispatcherPage = next
    renderDispatchers()
  })
  for (const p of paragraphs(panel)) {
    if (/^\d+ shown$/.test(p.textContent.trim())) p.textContent = records.length + ' shown'
  }
  const list = document.createElement('div')
  list.className = 'directory-records'
  list.style.color = light()?'#302c29':'#f0e8e0'
  if (!records.length) {
    const empty = document.createElement('p')
    empty.className = 'directory-empty'
    empty.append(emptyState('No matching dispatchers', 'Try a different search or account filter.'))
    list.append(empty)
  }
  for (const person of records) {
    const row = document.createElement('div')
    row.className='dispatcher-record'
    const lastActive = person.last_seen_at ? new Date(person.last_seen_at).toLocaleString() : '—'
    const load = Number.isInteger(person.current_load)
      ? person.current_load + (person.current_load === 1 ? ' request' : ' requests')
      : '—'
    for (const value of [person.name+'\n'+person.email,person.id,load,person.status+(person.flagged_at?' · Flagged':''),lastActive]) {
      const cell = document.createElement('span');cell.textContent=value;row.append(cell)
    }
    row.children[3].dataset.dispatcherStatus = person.status
    const identity = document.createElement('div')
    identity.className = 'dispatcher-directory-identity'
    const nameCell = row.firstElementChild
    nameCell.replaceWith(identity)
    identity.append(dispatcherAvatar(person.id), nameCell)
    row.tabIndex = 0
    row.setAttribute('role', 'button')
    row.setAttribute('aria-label', 'View profile for ' + person.name)
    row.onclick = () => showDispatcherProfile(person, row)
    list.append(row)
  }
  panel.append(list)
  alignDispatcherColumns()
}
function wrapDispatcherPanelAction(backToProfile) {
  const panel = document.createElement('section')
  panel.className = 'dispatcher-profile-panel dispatcher-profile-action-view'
  const back = document.createElement('button')
  back.type = 'button'
  back.setAttribute('aria-label', 'Back to profile')
  back.innerHTML = '<img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg">'
  back.className = 'dispatcher-profile-back'
  back.onclick = backToProfile || (() => showDispatcherProfile(selectedDispatcher, opener))
  const content = document.createElement('div')
  content.className = 'dispatcher-profile-action-content'
  content.append(...dialog.children)
  panel.append(back, content)
  dialog.classList.remove('anchored-action-menu', 'viewport-filter-menu', 'centered-feedback', 'frame-feedback')
  Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
  dialog.replaceChildren(panel)
  dialog.scrollTop = 0
  back.focus()
}

function showDispatcherProfile(dispatcher, trigger) {
  ++overlayRevision
  overlayId = undefined
  opener = trigger
  selectedDispatcher = dispatcher
  dispatcherManaging = true
  draft = {
    id: dispatcher.id, 'Full name': dispatcher.name, 'Official email': dispatcher.email,
    Gender: dispatcher.gender || '', Birthday: dispatcher.birthday || ''
  }
  dialog.classList.remove('anchored-action-menu', 'viewport-filter-menu', 'centered-feedback', 'frame-feedback')
  Object.assign(dialog.style, { width: '', height: '', inset: '', margin: '' })
  const panel = document.createElement('section')
  panel.className = 'dispatcher-profile-panel'
  panel.innerHTML = `
    <header><button type="button" aria-label="Back to Dispatcher Directory"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/bold/arrow-left-bold.svg"></button><h2>Profile</h2></header>
    <div class="dispatcher-profile-summary"><h3></h3><p></p><p></p><button type="button"><img alt="" src="https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/pencil-simple-fill.svg">Edit Profile</button></div>
    <dl></dl>
    <div class="dispatcher-profile-actions"></div>`
  const summary = panel.querySelector('.dispatcher-profile-summary')
  summary.prepend(dispatcherAvatar(dispatcher.id))
  summary.querySelector('h3').textContent = dispatcher.name
  const [email, id] = summary.querySelectorAll('p')
  email.textContent = dispatcher.email || '—'
  id.textContent = dispatcher.id
  panel.querySelector('header button').onclick = () => dialog.close()
  summary.querySelector('button').onclick = () => showDialog(light() ? 17076 : 17755, trigger)
  const details = panel.querySelector('dl')
  for (const [label, value] of [
    ['Status', dispatcher.status],
    ['Gender', dispatcher.gender || 'Not specified'],
    ['Birthday', birthdayLabel(dispatcher.birthday)],
    ['Age', ageFromBirthday(dispatcher.birthday) === null ? '—' : ageFromBirthday(dispatcher.birthday) + ' years old'],
    ['Last active', dispatcher.last_seen_at ? new Date(dispatcher.last_seen_at).toLocaleString() : '—'],
    ['Current load', dispatcher.current_load ?? '—'],
    ...(dispatcher.flagged_at ? [['Review reason', dispatcher.review_reason || '—']] : [])
  ]) {
    const term = document.createElement('dt')
    const description = document.createElement('dd')
    term.textContent = label
    description.textContent = value
    if (label === 'Status') description.dataset.dispatcherStatus = value
    details.append(term, description)
  }
  const actions = panel.querySelector('.dispatcher-profile-actions')
  function addAction(label, handler, symbol, tone) {
    const button = document.createElement('button')
    button.type = 'button'
    const icon = document.createElement('img')
    icon.alt = ''
    icon.src = 'https://cdn.jsdelivr.net/npm/@phosphor-icons/core@2.1.1/assets/fill/' + symbol + '-fill.svg'
    const text = document.createElement('span')
    text.textContent = label
    const chevron = document.createElement('span')
    chevron.setAttribute('aria-hidden', 'true')
    chevron.textContent = '›'
    button.append(icon, text, chevron)
    if (tone) button.dataset.tone = tone
    button.onclick = handler
    actions.append(button)
  }
  addAction('View Recent Logs', showDispatcherActivity, 'clock-counter-clockwise')
  if (dispatcher.flagged_at) addAction('Unflag account', unflagDispatcher, 'flag', 'positive')
  else addAction('Flag for review', () => showDialog(light() ? 16942 : 17887, trigger), 'flag', 'warning')
  if (dispatcher.status === 'Suspended') {
    addAction('Unsuspend account', () => showDialog(light() ? 16968 : 17913, trigger), 'lock-open', 'positive')
  } else {
    addAction('Suspend account', () => showDialog(light() ? 16955 : 17900, trigger), 'lock', 'danger')
  }
  dialog.replaceChildren(panel)
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
  panel.querySelector('header button').focus()
}

function alignDispatcherColumns() {
  const panel = desktop.querySelector('[data-name="Dispatcher directory"]')
  const list = panel?.querySelector('.directory-records')
  const firstRow = list?.firstElementChild
  if (!firstRow) return
  const scale = desktop.getBoundingClientRect().width / desktop.offsetWidth
  if (!scale) return
  const columns = ['DISPATCHER', 'ROLE', 'CURRENT LOAD', 'STATUS', 'LAST ACTIVE', 'ACTIONS']
    .map(heading => panel.querySelector(`[data-name="Column · ${heading}"]`))
  if (columns.every(Boolean)) {
    const rowLeft = firstRow.getBoundingClientRect().left
    const starts = columns.map(column => (column.getBoundingClientRect().left - rowLeft) / scale)
    const tracks = starts.slice(1).map((left, index) => `${left - starts[index]}px`)
    list.style.setProperty('--dispatcher-tracks', [...tracks, 'minmax(0, 1fr)'].join(' '))
    list.style.setProperty('--dispatcher-row-inset', `${starts[0]}px`)
  }

  for (const [heading, selector, property] of [
    ['LAST ACTIVE', 'span:nth-child(5)', '--last-active-offset']
  ]) {
    const header = panel.querySelector(`[data-name="Column · ${heading}"]`)
    const cell = firstRow.querySelector(selector)
    if (!header || !cell) continue
    list.style.removeProperty(property)
    const headerBounds = header.getBoundingClientRect()
    const cellBounds = cell.getBoundingClientRect()
    const offset = (headerBounds.left + headerBounds.width / 2
      - cellBounds.left - cellBounds.width / 2) / scale
    list.style.setProperty(property, `${offset}px`)
  }
}
addEventListener('hashchange', () => {
  if (!settingsChanged()) { render(); return }
  const next = Number(Object.keys(views).find(key => views[key] === location.hash.slice(1)) || 13617)
  if (next === current) return
  history.replaceState(null, '', '#' + views[current])
  navigate(next)
})
addEventListener('beforeunload', event => {
  if (!settingsChanged()) return
  event.preventDefault()
  event.returnValue = ''
})
addEventListener('resize',resize)
resize()
render()

