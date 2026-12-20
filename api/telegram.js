// api/telegram.js — Telegram bot webhook handler
import { completeDirectSendu, completeSenduDeposit, completeSenduWithdrawal, completeWalletLink, createWalletChallenge, createWithdrawalChallenge, directAnnouncementText, getDirectSendu, getSenduAction, handlePrivateSenduCommand, handleTippingCallback, handleTippingCommand, isPrivateSenduCommand, isTippingCallback, isTippingCommand, markDirectSenduAnnounced, markDirectSenduApprovalMessageDeleted, markDirectSenduRecipientNotified, observeTippingUser, saveDirectSenduApprovalMessage, tippingEnabledForChat } from '../lib/tipping.js'

const TOKEN = process.env.TELEGRAM_BOT_TOKEN

const SUPPLY = 996.74e9
const KENDU_ETH_CA  = '0xaa95f26e30001251fb905d264Aa7b00eE9dF6C18'
const LP_ETH        = '0xd9f2a7471d1998c69de5cae6df5d3f070f01df9f'
const LP_BASE       = '0xFBFD0e1838A101a26FDB5D4ae0B4D17153eCA66B'
const LP_SOL        = 'B34Pu6w8eecYRXLEDxBCPy5JoFLy3iycLAPJpYiwbKMK'
const BUY_CHAINS    = [
  {
    key: 'eth',
    label: 'ETH',
    network: 'eth',
    pool: LP_ETH,
    spentSymbol: 'ETH',
    txUrl: hash => `https://etherscan.io/tx/${hash}`,
    walletUrl: wallet => `https://etherscan.io/address/${wallet}`,
  },
  {
    key: 'base',
    label: 'BASE',
    network: 'base',
    pool: LP_BASE.toLowerCase(),
    spentSymbol: 'ETH',
    txUrl: hash => `https://basescan.org/tx/${hash}`,
    walletUrl: wallet => `https://basescan.org/address/${wallet}`,
  },
  {
    key: 'sol',
    label: 'SOL',
    network: 'solana',
    pool: LP_SOL,
    spentSymbol: 'SOL',
    txUrl: hash => `https://solscan.io/tx/${hash}`,
    walletUrl: wallet => `https://solscan.io/account/${wallet}`,
  },
]
const ARB_EFF       = 0.6
const ETHERSCAN_KEY = process.env.ETHERSCAN_API_KEY || 'M5XZ6NDDYYQ5HY9KVUQDJ12ME484DVEP4A'
const INITIAL_POOL_WETH = 0.9
const INITIAL_POOL_KENDU = 1e12

// Curated CEX hot wallets excluded from HHI (EOAs, can't be detected on-chain) --
// mirrors src/utils/constants.js EXCHANGE_WALLETS.
const HHI_EXCLUDED = [
  '0x22f83e4b9cB95CB99B88E8f4f15ea598C74c2788'.toLowerCase(),
  '0x6D0D19bddDC5ED1dD501430c9621DD37ebd9062d'.toLowerCase(),
]

const SOCIAL_LINK_HOSTS = [
  { source: 'X', hosts: ['x.com', 'twitter.com', 'mobile.twitter.com'] },
  { source: 'Reddit', hosts: ['reddit.com', 'www.reddit.com', 'old.reddit.com', 'redd.it'] },
  { source: 'Stocktwits', hosts: ['stocktwits.com', 'www.stocktwits.com'] },
  { source: 'Instagram', hosts: ['instagram.com', 'www.instagram.com'] },
]

const REMINDER_MOD_USER_IDS = new Set([
  7414795595,
  2057329092,
  997118946,
  5551033095,
  6004758467,
  2138521307,
  1060998761,
  5763971394,
  1522166588,
  7201780390,
  7121153662,
  7160130339,
  6812909462,
  6655137709,
  1185649502,
  7207670161,
  7025569841,
  1610630446,
])

const TIERS = [
  { name: 'Seaweed',     min: 0,      max: 1e6   },
  { name: 'Plankton',    min: 1e6,    max: 5e6   },
  { name: 'Shrimp',      min: 5e6,    max: 10e6  },
  { name: 'Magikarp',    min: 10e6,   max: 20e6  },
  { name: 'Crab',        min: 20e6,   max: 35e6  },
  { name: 'Sardine',     min: 35e6,   max: 50e6  },
  { name: 'Stingray',    min: 50e6,   max: 75e6  },
  { name: 'Octopus',     min: 75e6,   max: 100e6 },
  { name: 'Dolphin',     min: 100e6,  max: 150e6 },
  { name: 'Barracuda',   min: 150e6,  max: 200e6 },
  { name: 'Shark',       min: 200e6,  max: 300e6 },
  { name: 'Orca',        min: 300e6,  max: 400e6 },
  { name: 'Swordfish',   min: 400e6,  max: 500e6 },
  { name: 'Whale',       min: 500e6,  max: 700e6 },
  { name: 'Leviathan',   min: 700e6,  max: 900e6 },
  { name: 'Kraken',      min: 900e6,  max: 1.2e9 },
  { name: 'Chadasaurus', min: 1.2e9,  max: 1.6e9 },
  { name: 'Megalodon',   min: 1.6e9,  max: 2.3e9 },
  { name: 'Gyarados',    min: 2.3e9,  max: 3.5e9 },
  { name: 'Godwhale',    min: 3.5e9,  max: 4.5e9 },
  { name: 'Eternal',     min: 4.5e9,  max: Infinity },
]

function tierFor(tokens) {
  if (!isFinite(tokens) || tokens <= 0) return null
  return TIERS.find(t => tokens >= t.min && tokens < t.max) || TIERS[TIERS.length - 1]
}

function parseTokens(str) {
  if (!str) return null
  const m = str.toUpperCase().match(/^([\d.]+)\s*([KMBT]?)$/)
  if (!m) return null
  const mult = { '': 1, 'K': 1e3, 'M': 1e6, 'B': 1e9, 'T': 1e12 }[m[2]] ?? 1
  return parseFloat(m[1]) * mult
}

function parseMC(str) {
  if (!str) return null
  const m = str.replace(/\$/g, '').toUpperCase().match(/^([\d.]+)\s*([KMBT]?)$/)
  if (!m) return null
  const mult = { '': 1, 'K': 1e3, 'M': 1e6, 'B': 1e9, 'T': 1e12 }[m[2]] ?? 1
  return parseFloat(m[1]) * mult
}

function fmt(n) {
  if (!isFinite(n)) return '—'
  if (n >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T'
  if (n >= 1e9)  return '$' + (n / 1e9).toFixed(2) + 'B'
  if (n >= 1e6)  return '$' + (n / 1e6).toFixed(2) + 'M'
  if (n >= 1e3)  return '$' + (n / 1e3).toFixed(1) + 'K'
  return '$' + n.toFixed(2)
}

async function sendMessage(chatId, text, options = {}) {
  const { isFrenchChat, frenchText } = await import('../lib/french-chat.mjs')
  const { alreadyLocalized, ...telegramOptions } = options
  if (isFrenchChat(chatId) && !alreadyLocalized) text = frenchText(text)
  await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', ...telegramOptions }),
  })
}

async function trySendPrivateMessage(message) {
  try {
    const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: message.chatId,
        text: message.text,
        parse_mode: 'HTML',
        ...message.options,
      }),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      console.error(`[sendu:private] ${error.description || `Telegram returned ${response.status}`}`)
      return { delivered: false }
    }
    const result = await response.json().catch(() => ({}))
    return { delivered: true, messageId: result.result?.message_id }
  } catch (error) {
    console.error(`[sendu:private] ${error.message}`)
    return { delivered: false }
  }
}

async function deleteDirectApprovalMessage(request) {
  if (!request.approval_chat_id || !request.approval_message_id || request.approval_message_deleted_at) return
  try {
    const response = await fetch(`https://api.telegram.org/bot${TOKEN}/deleteMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: request.approval_chat_id, message_id: request.approval_message_id }),
    })
    if (!response.ok) {
      const error = await response.json().catch(() => ({}))
      throw new Error(error.description || `Telegram returned ${response.status}`)
    }
    await markDirectSenduApprovalMessageDeleted(request.id)
  } catch (error) {
    console.error(`[sendu:delete-approval] request=${request.id} ${error.message}`)
  }
}

async function notifyDirectRecipient(request) {
  if (request.recipient_notified_at) return
  try {
    await sendMessageChecked(
      request.recipient_id,
      `<b>Kendu Sendu received!</b>\nYou received <b>${request.amount} Kendu</b>.\n\n<a href="https://basescan.org/tx/${request.tx_hash}">View Base transaction</a>`,
      { disable_web_page_preview: true, link_preview_options: { is_disabled: true } },
    )
    await markDirectSenduRecipientNotified(request.id)
  } catch (error) {
    console.error(`[sendu:recipient-notification] request=${request.id} ${error.message}`)
  }
}

async function sendMessageChecked(chatId, text, options = {}) {
  const response = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML', ...options }),
  })
  if (!response.ok) {
    const error = await response.json().catch(() => ({}))
    throw new Error(error.description || `Telegram returned ${response.status}`)
  }
}

async function answerCallbackQuery(callbackQueryId, text, showAlert = false) {
  await fetch(`https://api.telegram.org/bot${TOKEN}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: callbackQueryId, text, show_alert: showAlert }),
  })
}

async function sendPhoto(chatId, imageUrl, caption) {
  const { isFrenchChat, frenchText } = await import('../lib/french-chat.mjs')
  if (isFrenchChat(chatId)) caption = frenchText(caption)
  await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, photo: imageUrl, caption, parse_mode: 'HTML' }),
  })
}

async function sendAnimation(chatId, animationUrl, caption = '') {
  await fetch(`https://api.telegram.org/bot${TOKEN}/sendAnimation`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, animation: animationUrl, caption, parse_mode: 'HTML' }),
  })
}

async function latestBuysText(french = false) {
  const sections = await Promise.all(BUY_CHAINS.map(async chain => {
    try {
      const buys = await fetchLatestChainBuys(chain, french)
      if (!buys.length) return `<b>${chain.label}</b>\nNo recent buys found.`
      return [`<b>${chain.label}</b>`, ...buys.map(buy => formatBuyListItem(buy, french))].join('\n\n')
    } catch (err) {
      console.error(`[buys:${chain.label}] ${err.message}`)
      return `<b>${chain.label}</b>\nUnable to load recent buys.`
    }
  }))

  return `<b>Latest Kendu Buys</b>\n\n${sections.join('\n\n')}`
}

async function fetchLatestChainBuys(chain, french = false) {
  const url = `https://api.geckoterminal.com/api/v2/networks/${chain.network}/pools/${chain.pool}/trades?limit=100`
  const r = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  const json = await r.json().catch(() => null)
  if (!r.ok) throw new Error(json?.errors?.[0]?.title || `GeckoTerminal returned ${r.status}`)

  return (json?.data || [])
    .map(trade => normalizeBuyListTrade(chain, trade))
    .filter(Boolean)
    .filter(buy => french ? buy.usd > 1000 : buy.usd >= buyMinUsd(chain.key))
    .slice(0, 1)
}

function normalizeBuyListTrade(chain, trade) {
  const attr = trade.attributes || {}
  if (attr.kind !== 'buy') return null
  const timestamp = Date.parse(attr.block_timestamp)
  const usd = Number(attr.volume_in_usd)
  const spentNative = Number(attr.from_token_amount)
  const tokens = Number(attr.to_token_amount)
  if (!isFinite(timestamp) || !isFinite(usd) || !isFinite(tokens)) return null
  return {
    chain,
    timestamp,
    usd,
    spentNative,
    tokens,
    hash: attr.tx_hash,
    wallet: attr.tx_from_address,
  }
}

function formatBuyListItem(buy, french = false) {
  const native = isFinite(buy.spentNative) ? ` (${formatNative(buy.spentNative)} ${buy.chain.spentSymbol})` : ''
  return [
    `-${formatBuyTimestamp(buy.timestamp, french)}-`,
    `Spent: <b>${formatExactUSD(buy.usd)}</b>${native}`,
    `Got: <b>${formatTokenAmount(buy.tokens)} Kendu</b>`,
    formatBuyLinks(buy),
  ].join('\n')
}

function formatBuyLinks(buy) {
  const links = []
  if (buy.wallet) links.push(`<a href="${buy.chain.walletUrl(buy.wallet)}">Wallet</a>`)
  if (buy.hash) links.push(`<a href="${buy.chain.txUrl(buy.hash)}">TX</a>`)
  return links.length ? links.join(' / ') : ''
}

function buyMinUsd(chainKey) {
  return Number(process.env[`BUY_BOT_${String(chainKey).toUpperCase()}_MIN_USD`] || process.env.BUY_BOT_MIN_USD || 5)
}

function formatBuyTimestamp(timestamp, french = false) {
  return new Intl.DateTimeFormat(french ? 'fr-FR' : 'en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(timestamp))
}

function formatExactUSD(n) {
  if (!isFinite(Number(n))) return '—'
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatTokenAmount(n) {
  return Math.round(Number(n)).toLocaleString('en-US')
}

function formatNative(n) {
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: 6 })
}

function envFlagDisabled(value) {
  return /^(false|0|off|disabled)$/i.test(String(value || '').trim())
}

function remindersEnabled() {
  return !envFlagDisabled(process.env.REMIND_ENABLED)
}

function canBypassReminderToggle(message) {
  return REMINDER_MOD_USER_IDS.has(message.from?.id)
}

function parseReminderToggle(rawText) {
  const args = rawText.replace(/^\/remind(?:@\w+)?\s*/i, '').trim().toLowerCase()
  if (args === 'on' || args === 'enable' || args === 'enabled') return { type: 'toggle', enabled: true }
  if (args === 'off' || args === 'disable' || args === 'disabled') return { type: 'toggle', enabled: false }
  if (args === 'status') return { type: 'status' }
  return null
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

function parseReminderDuration(amount, unit) {
  const n = Number(amount)
  if (!isFinite(n) || n <= 0) return null
  const multipliers = {
    second: 1000,
    seconds: 1000,
    sec: 1000,
    secs: 1000,
    minute: 60 * 1000,
    minutes: 60 * 1000,
    min: 60 * 1000,
    mins: 60 * 1000,
    hour: 60 * 60 * 1000,
    hours: 60 * 60 * 1000,
    hr: 60 * 60 * 1000,
    hrs: 60 * 60 * 1000,
    day: 24 * 60 * 60 * 1000,
    days: 24 * 60 * 60 * 1000,
    week: 7 * 24 * 60 * 60 * 1000,
    weeks: 7 * 24 * 60 * 60 * 1000,
    month: 30 * 24 * 60 * 60 * 1000,
    months: 30 * 24 * 60 * 60 * 1000,
    year: 365 * 24 * 60 * 60 * 1000,
    years: 365 * 24 * 60 * 60 * 1000,
  }
  const multiplier = multipliers[String(unit).toLowerCase()]
  return multiplier ? Math.round(n * multiplier) : null
}

function reminderUsage() {
  return [
    '<b>Usage:</b>',
    '/remind chat in 10 minutes do the thing',
    '/remind the chat in 2 hours raid',
    '/remind @user in 1 day to do the thing',
    '/remind list',
  ].join('\n')
}

function formatReminderTime(timestamp, french = false) {
  return new Intl.DateTimeFormat(french ? 'fr-FR' : 'en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(timestamp))
}

function cleanReminderNote(note) {
  return note.trim().replace(/^to\s+/i, '')
}

function cleanChatReminderNote(note) {
  return cleanReminderNote(note).replace(/^that\s+/i, '')
}

function formatAddressedReminder(target, note) {
  return `${target}, ${toSecondPerson(cleanReminderNote(note))}`
}

function toSecondPerson(note) {
  const text = note.trim()
  const match = text.match(/^(?:that\s+)?(?:he|she|they)\s+(.+)$/i)
  if (!match) return text

  let rest = match[1].trim()
  const directReplacements = [
    [/^isn't\b/i, "aren't"],
    [/^aren't\b/i, "aren't"],
    [/^is\b/i, 'are'],
    [/^are\b/i, 'are'],
    [/^wasn't\b/i, "weren't"],
    [/^weren't\b/i, "weren't"],
    [/^was\b/i, 'were'],
    [/^were\b/i, 'were'],
    [/^hasn't\b/i, "haven't"],
    [/^haven't\b/i, "haven't"],
    [/^has\b/i, 'have'],
    [/^have\b/i, 'have'],
    [/^doesn't\b/i, "don't"],
    [/^don't\b/i, "don't"],
    [/^does\b/i, 'do'],
    [/^do\b/i, 'do'],
  ]

  for (const [pattern, replacement] of directReplacements) {
    if (pattern.test(rest)) return `you ${rest.replace(pattern, replacement)}`
  }

  rest = rest.replace(/^([A-Za-z]+)\b/, verb => singularVerbToBase(verb))
  return `you ${rest}`
}

function singularVerbToBase(verb) {
  const lower = verb.toLowerCase()
  const unchanged = new Set(['can', 'could', 'may', 'might', 'must', 'should', 'will', 'would'])
  if (unchanged.has(lower)) return verb
  if (lower.endsWith('ies')) return verb.slice(0, -3) + 'y'
  if (/(ches|shes|sses|xes|zes|oes)$/i.test(verb)) return verb.slice(0, -2)
  if (lower.endsWith('s') && !lower.endsWith('ss')) return verb.slice(0, -1)
  return verb
}

function normalizeFrenchReminder(rawText) {
  const units = { seconde: 'seconds', minute: 'minutes', heure: 'hours', jour: 'days', semaine: 'weeks', mois: 'months', an: 'years', année: 'years' }
  return rawText.replace(/^(\/remind(?:@\w+)?\s+(?:(?:@\w+|chat)\s+)?)dans\s+(\d+(?:[.,]\d+)?)\s*(secondes?|minutes?|heures?|jours?|semaines?|mois|ans?|années?)\s+/i,
    (_, prefix, amount, unit) => `${prefix}in ${amount.replace(',', '.')} ${units[unit.toLowerCase()] || units[unit.toLowerCase().replace(/s$/, '')]} `)
}

function parseReminder(rawText, chatId, message) {
  const args = rawText.replace(/^\/remind(?:@\w+)?\s*/i, '').trim()
  if (!args || /^help$/i.test(args)) return { type: 'usage' }
  if (/^list$/i.test(args)) return { type: 'list' }

  const cancel = args.match(/^cancel\s+([A-Za-z0-9_-]+)$/i)
  if (cancel) return { type: 'cancel', id: cancel[1] }

  const direct = args.match(/^(@[A-Za-z0-9_]{1,32})\s+(.+)$/)
  if (direct) {
    const target = direct[1]
    const rest = direct[2].trim()
    const timed = rest.match(/^in\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\s+(.+)$/i)
    if (timed) {
      const delayMs = parseReminderDuration(timed[1], timed[2])
      const note = timed[3].trim()
      if (!delayMs || !note) return { type: 'usage' }
      const dueAt = Date.now() + delayMs
      return buildScheduledReminder(chatId, message, dueAt, formatAddressedReminder(target, note))
    }

    const note = rest.trim()
    if (!note) return { type: 'usage' }
    return { type: 'direct', message: escapeHTML(formatAddressedReminder(target, note)) }
  }

  const timed = args.match(/^(?:(?:the\s+)?chat\s+)?in\s+(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|months?|years?)\s+(.+)$/i)
  if (timed) {
    const delayMs = parseReminderDuration(timed[1], timed[2])
    const note = cleanChatReminderNote(timed[3])
    if (!delayMs || !note) return { type: 'usage' }
    const dueAt = Date.now() + delayMs
    return buildScheduledReminder(chatId, message, dueAt, `<b>Reminder:</b> ${note}`)
  }

  return { type: 'usage' }
}

function buildScheduledReminder(chatId, message, dueAt, reminderText) {
  const id = Math.random().toString(36).slice(2, 8).toUpperCase()
  return {
    type: 'scheduled',
    dueAt,
    reminder: {
      id,
      chatId,
      chatTitle: message.chat?.title || '',
      message: escapeHTML(reminderText).replace(/^&lt;b&gt;Reminder:&lt;\/b&gt;/, '<b>Reminder:</b>'),
      dueAt,
      createdAt: Date.now(),
      createdBy: message.from?.username ? `@${message.from.username}` : String(message.from?.id || ''),
    },
  }
}

async function reminderApp(action, payload = {}) {
  const url = process.env.GOOGLE_REMINDER_WEBAPP_URL
  const secret = process.env.GOOGLE_REMINDER_SECRET
  if (!url || !secret) throw new Error('Reminder app is not configured')

  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ secret, action, ...payload }),
  })
  const body = await r.text()
  let json
  try {
    json = JSON.parse(body)
  } catch {
    const googleError = body.match(/<title>([^<]+)<\/title>/i)?.[1]
    throw new Error(`Reminder app returned an invalid response (${r.status}${googleError ? `: ${googleError}` : ''})`)
  }
  if (!r.ok || !json?.ok) throw new Error(json?.error || `Reminder app error (${r.status})`)
  return json
}

function extractTrackedLinks(message) {
  const text = message.text || message.caption || ''
  if (!text) return []

  const urls = new Set()
  const entities = [...(message.entities || []), ...(message.caption_entities || [])]
  for (const entity of entities) {
    if (entity.type === 'text_link' && entity.url) {
      urls.add(entity.url)
    } else if (entity.type === 'url' && Number.isInteger(entity.offset) && Number.isInteger(entity.length)) {
      urls.add(text.slice(entity.offset, entity.offset + entity.length))
    }
  }

  const urlMatches = text.match(/https?:\/\/[^\s<>"']+/gi) || []
  urlMatches.forEach(url => urls.add(url))

  return [...urls]
    .map(url => normalizeTrackedLink(url, text))
    .filter(Boolean)
}

function normalizeTrackedLink(rawUrl, messageText) {
  const cleanedUrl = String(rawUrl || '').replace(/[).,\]]+$/g, '')
  try {
    const parsed = new URL(cleanedUrl)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    const match = SOCIAL_LINK_HOSTS.find(item => item.hosts.some(allowed => host === allowed || host.endsWith(`.${allowed}`)))
    if (!match) return null
    return {
      source: match.source,
      url: parsed.toString(),
      text: messageText.replace(/\s+/g, ' ').trim().slice(0, 220),
    }
  } catch {
    return null
  }
}

async function logTrackedLinks(message, chatId) {
  const links = extractTrackedLinks(message)
  if (!links.length) return

  try {
    await reminderApp('logLinks', {
      chatId,
      chatTitle: message.chat?.title || '',
      createdAt: (message.date ? Number(message.date) * 1000 : Date.now()),
      createdBy: linkSenderName(message),
      messageId: message.message_id || '',
      links,
    })
  } catch (err) {
    console.error(`[links] ${err.message}`)
  }
}

function parseLatestLinksFilter(rawText) {
  const arg = rawText.replace(/^\/(?:smash|latestlinks|links)(?:@\w+)?\s*/i, '').trim().toLowerCase()
  if (!arg || arg === 'all') return null
  const words = arg.split(/[^a-z0-9]+/).filter(Boolean)
  if (words.some(word => ['all', 'everything'].includes(word))) return null
  if (words.some(word => ['x', 'twitter'].includes(word))) return 'X'
  if (words.some(word => ['reddit', 'redd'].includes(word))) return 'Reddit'
  if (words.some(word => ['stocktwits', 'st'].includes(word))) return 'Stocktwits'
  if (words.some(word => ['instagram', 'ig', 'insta'].includes(word))) return 'Instagram'
  return null
}

function formatLatestLinks(links, source, french = false) {
  if (!links.length) {
    return source
      ? `No saved ${escapeHTML(source)} links yet.`
      : 'No saved X, Reddit, Stocktwits, or Instagram links yet.'
  }

  const title = french ? (source ? `Derniers liens ${source}` : 'Derniers liens sociaux') : (source ? `Latest ${source} Links` : 'Latest Social Links')
  const lines = links.map((link, i) => {
    const when = formatLinkTime(link.createdAt, french)
    const by = link.createdBy ? ` ${french ? 'par' : 'by'} ${escapeHTML(nonPingingName(link.createdBy))}` : ''
    return `${i + 1}. <b>${escapeHTML(link.source)}</b> — ${escapeHTML(when)}${by}\n${escapeHTML(link.url)}`
  })
  return `<b>${title}</b>\n\n${lines.join('\n\n')}`
}

function linkSenderName(message) {
  if (message.from?.username) return message.from.username
  return String(message.from?.id || '')
}

function nonPingingName(value) {
  return String(value || '').replace(/^@+/, '')
}

function formatLinkTime(timestamp, french = false) {
  if (!isFinite(Number(timestamp))) return french ? 'heure inconnue' : 'unknown time'
  return new Intl.DateTimeFormat(french ? 'fr-FR' : 'en-US', {
    timeZone: 'America/New_York',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(new Date(Number(timestamp)))
}

function extractInlineCommand(rawText) {
  const match = String(rawText || '').match(/(?:^|\s)(\/[A-Za-z0-9_]+(?:@[A-Za-z0-9_]+)?(?:[^\S\r\n]+[\s\S]*)?)$/)
  if (!match) return null
  return match[1].trim()
}

async function getPrice() {
  const [ethRes, kenduRes] = await Promise.all([
    fetch('https://api.coingecko.com/api/v3/simple/price?ids=ethereum&vs_currencies=usd&include_24hr_change=true', { cache: 'no-store' }),
    fetch('https://api.dexscreener.com/latest/dex/tokens/0xaa95f26e30001251fb905d264Aa7b00eE9dF6C18', { cache: 'no-store' }),
  ])
  const ethJson   = await ethRes.json()
  const kenduJson = await kenduRes.json()
  const pair = (kenduJson?.pairs || []).find(p => p.chainId === 'ethereum') || kenduJson?.pairs?.[0]
  return {
    ethPrice:    ethJson.ethereum?.usd,
    ethChange:   ethJson.ethereum?.usd_24h_change,
    kenduChange: pair?.priceChange?.h24 ? Number(pair.priceChange.h24) : null,
  }
}

async function getMCap() {
  const r = await fetch('https://api.dexscreener.com/latest/dex/tokens/0xaa95f26e30001251fb905d264Aa7b00eE9dF6C18', { cache: 'no-store' })
  const j = await r.json()
  const pair = (j?.pairs || []).find(p => p.chainId === 'ethereum') || j?.pairs?.[0]
  return pair?.marketCap
}

async function getGas() {
  const params = new URLSearchParams({ chainid: '1', module: 'gastracker', action: 'gasoracle', apikey: ETHERSCAN_KEY })
  const r = await fetch(`https://api.etherscan.io/v2/api?${params}`, { cache: 'no-store' })
  const j = await r.json()
  if (j.status !== '1') throw new Error(j.message || 'Gas API error')
  const d = j.result
  return {
    fast:     Number(d.FastGasPrice),
    standard: Number(d.ProposeGasPrice),
    eco:      Number(d.SafeGasPrice),
  }
}

// Batched eth_getCode + token0() probe -- mirrors api/holders.js, used to exclude
// LPs/routers/bridges from HHI without a manual address list.
async function getOnchainFlags(addresses) {
  try {
    const batch = []
    addresses.forEach((addr, i) => {
      batch.push({ jsonrpc: '2.0', id: `code${i}`, method: 'eth_getCode', params: [addr, 'latest'] })
    })
    const r = await fetch('https://ethereum.publicnode.com', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(5000),
    })
    if (!r.ok) return addresses.map(() => false)
    const results = await r.json()
    const byId = new Map(results.map(item => [item.id, item.result]))
    return addresses.map((_, i) => {
      const code = byId.get(`code${i}`)
      return typeof code === 'string' && code !== '0x'
    })
  } catch {
    return addresses.map(() => false)
  }
}

async function getHHI() {
  const apiKey = process.env.ETHPLORER_API_KEY || 'freekey'
  const r = await fetch(`https://api.ethplorer.io/getTopTokenHolders/${KENDU_ETH_CA}?apiKey=${apiKey}&limit=100`, { cache: 'no-store' })
  const j = await r.json()
  if (!j.holders) throw new Error(j.error?.message || 'No holders data')
  const isContract = await getOnchainFlags(j.holders.map(h => h.address))
  const excludeSet = new Set(HHI_EXCLUDED)
  const filtered = j.holders.filter((h, i) => !isContract[i] && !excludeSet.has(h.address.toLowerCase()))
  const sum = filtered.reduce((acc, h) => {
    const share = Number(h.share)
    return isFinite(share) ? acc + share * share : acc
  }, 0)
  return Math.round(sum * 100) / 100
}

function hhiLabel(hhi) {
  if (hhi == null || !isFinite(hhi)) return '—'
  if (hhi < 1500) return 'Low'
  if (hhi < 2500) return 'Moderate'
  return 'High'
}

async function getImpactData() {
  const DEX = 'https://api.dexscreener.com/latest/dex/pairs'
  const [ethRes, baseRes, solRes, onChainRes] = await Promise.allSettled([
    fetch(`${DEX}/ethereum/${LP_ETH}`, { cache: 'no-store' }),
    fetch(`${DEX}/base/${LP_BASE}`,    { cache: 'no-store' }),
    fetch(`${DEX}/solana/${LP_SOL}`,   { cache: 'no-store' }),
    fetch(`https://kendu-dashboard.com/api/reserves?pool=${LP_ETH}`, { cache: 'no-store' }),
  ])
  const parsePair = res => {
    if (res.status !== 'fulfilled') return {}
    return res.value.json().then(j => {
      const pair = j?.pairs?.[0] || j?.pair
      return { liq: Number(pair?.liquidity?.usd || 0), mc: Number(pair?.marketCap || 0) }
    }).catch(() => ({}))
  }
  const [eth, base, sol] = await Promise.all([parsePair(ethRes), parsePair(baseRes), parsePair(solRes)])
  let ethLiq = eth.liq || 0
  if (onChainRes.status === 'fulfilled') {
    const j = await onChainRes.value.json().catch(() => ({}))
    if (j.liquidityUSD > 0) ethLiq = j.liquidityUSD
  }
  const currentMC = eth.mc || base.mc || sol.mc || null
  const liquidity = { eth: ethLiq || null, base: base.liq || null, sol: sol.liq || null }
  const effLiq = (liquidity.eth || 0) + ((liquidity.base || 0) + (liquidity.sol || 0)) * ARB_EFF
  return { currentMC, liquidity, effLiq }
}

function impactCalcMC(currentMC, effLiq, tradeUSD) {
  const q    = effLiq / 2
  const mult = Math.pow((q + tradeUSD) / q, 2)
  return { newMC: currentMC * mult, pctChange: (mult - 1) * 100 }
}

function impactTokens(chainLiq, price, tradeUSD) {
  if (!chainLiq || !price || !tradeUSD) return null
  const q  = chainLiq / 2
  const x0 = q / price
  return x0 - (x0 * q) / (q + tradeUSD)
}

function impactRequiredBuy(currentMC, effLiq, targetMC) {
  if (targetMC <= currentMC || !effLiq) return null
  return (effLiq / 2) * (Math.sqrt(targetMC / currentMC) - 1)
}

async function getVolume24h() {
  const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/eth/pools/${LP_ETH}`, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  if (!r.ok) return 0
  const j = await r.json()
  return Number(j?.data?.attributes?.volume_usd?.h24 ?? 0)
}

async function getPoolGrowth(days = null) {
  const currentRequest = fetch(`https://kendu-dashboard.com/api/reserves?pool=${LP_ETH}`, { cache: 'no-store' })
  const historicalRequest = days == null
    ? null
    : fetch(`https://kendu-dashboard.com/api/reserves?pool=${LP_ETH}&timestamp=${Math.floor((Date.now() - days * 86400000) / 1000)}`, { cache: 'no-store' })
  const [currentResponse, historicalResponse] = await Promise.all([currentRequest, historicalRequest])
  if (!currentResponse.ok) throw new Error(`Pool reserves returned ${currentResponse.status}`)
  if (historicalResponse && !historicalResponse.ok) {
    const error = await historicalResponse.json().catch(() => ({}))
    throw new Error(error.error || `Historical reserves returned ${historicalResponse.status}`)
  }
  const currentData = await currentResponse.json()
  const historicalData = historicalResponse ? await historicalResponse.json() : null
  const currentWeth = Number(currentData?.wethAmount)
  const currentKendu = Number(currentData?.kenduAmount)
  const startingWeth = historicalData ? Number(historicalData?.wethAmount) : INITIAL_POOL_WETH
  const startingKendu = historicalData ? Number(historicalData?.kenduAmount) : INITIAL_POOL_KENDU
  if (!isFinite(currentWeth) || currentWeth <= 0) throw new Error('Pool reserves unavailable')
  if (!isFinite(currentKendu) || currentKendu <= 0) throw new Error('Current KENDU reserves unavailable')
  if (!isFinite(startingWeth) || startingWeth <= 0) throw new Error('Historical pool reserves unavailable')
  if (!isFinite(startingKendu) || startingKendu <= 0) throw new Error('Historical KENDU reserves unavailable')
  const adjustedStartingWeth = Math.sqrt(startingWeth * startingKendu * currentWeth / currentKendu)
  const depthMultiplier = currentWeth / adjustedStartingWeth
  return {
    currentWeth,
    startingWeth,
    multiplier: currentWeth / startingWeth,
    wethChange: ((currentWeth / startingWeth) - 1) * 100,
    adjustedStartingWeth,
    depthMultiplier,
    depthChange: (depthMultiplier - 1) * 100,
  }
}

function parsePoolGrowthRange(rawText) {
  const arg = rawText.replace(/^\/poolgrowth(?:@\w+)?\s*/i, '').trim()
  if (!arg) return null
  const match = arg.match(/^(\d+)(d|w|m|y)$/i)
  if (!match) return undefined
  const count = Number(match[1])
  if (!Number.isInteger(count) || count <= 0) return undefined
  const unit = match[2].toLowerCase()
  const days = count * { d: 1, w: 7, m: 30, y: 365 }[unit]
  const names = { d: ['day', 'days'], w: ['week', 'weeks'], m: ['month', 'months'], y: ['year', 'years'] }
  return { days, label: `${count} ${names[unit][count === 1 ? 0 : 1]}` }
}

async function getVolumeCandles(days) {
  const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/eth/pools/${LP_ETH}/ohlcv/day?limit=${days}&currency=usd`, { headers: { Accept: 'application/json' }, cache: 'no-store' })
  const j = await r.json()
  const ohlcv = j?.data?.attributes?.ohlcv_list || []
  return [...ohlcv]
    .sort((a, b) => a[0] - b[0])
    .map(([ts, , , , close, vol]) => ({ date: new Date(ts * 1000), vol: Number(vol), mc: Number(close) * SUPPLY }))
}

// Nearest-date lookup used to overlay an MC line onto charts whose own data
// points (CSV holder snapshots) don't share exact dates with the OHLCV-derived
// MC series. Returns null (gap, chart skips it via spanGaps) past maxDiffDays.
function nearestMc(series, targetDate, maxDiffDays = 2) {
  let best = null, bestDiff = Infinity
  for (const pt of series) {
    const diff = Math.abs(pt.date - targetDate)
    if (diff < bestDiff) { bestDiff = diff; best = pt }
  }
  return best && bestDiff <= maxDiffDays * 86400000 ? best.mc : null
}

async function buildVolumeChartUrl(candles, rangeLabel, opts = {}) {
  const { frenchText } = await import('../lib/french-chat.mjs')
  const tr = opts.french ? frenchText : text => text
  const title   = tr(`Kendu Volume - ${rangeLabel}`)
  const step    = Math.max(1, Math.floor(candles.length / 40))
  const sampled = candles.filter((_, i) => i % step === 0 || i === candles.length - 1)
  const labels  = sampled.map(c => c.date.toLocaleDateString(opts.french ? 'fr-FR' : 'en-US', { month: 'short', day: 'numeric' }))
  const data    = sampled.map(c => c.vol)

  const datasets = [{ label: 'Volume', data, backgroundColor: 'rgba(255,107,74,0.7)', yAxisID: 'y' }]
  const yAxes = [{ id: 'y', position: 'left', ticks: { fontColor: '#ffffff', fontSize: 11 }, gridLines: { color: 'rgba(255,255,255,0.15)' } }]

  if (opts.overlayMc) {
    datasets.push({
      type: 'line',
      label: tr('Market Cap ($M)'),
      data: sampled.map(c => c.mc / 1e6),
      borderColor: '#5AC8FA',
      backgroundColor: 'rgba(90,200,250,0.15)',
      borderWidth: 2,
      pointRadius: 0,
      fill: false,
      lineTension: 0.3,
      yAxisID: 'y2',
    })
    yAxes.push({ id: 'y2', position: 'right', scaleLabel: { display: true, labelString: 'MC ($M)', fontColor: '#5AC8FA' }, ticks: { fontColor: '#5AC8FA', fontSize: 11 }, gridLines: { display: false } })
  }

  const config = {
    type: 'bar',
    data: { labels, datasets },
    options: {
      legend: { display: !!opts.overlayMc, labels: { fontColor: '#ffffff' } },
      title: { display: true, text: title, fontColor: '#FF6B4A', fontSize: 14, fontStyle: 'bold' },
      scales: {
        xAxes: [{ ticks: { fontColor: '#ffffff', maxTicksLimit: 5, maxRotation: 0, fontSize: 11 }, gridLines: { color: 'rgba(255,255,255,0.15)' } }],
        yAxes,
      },
      layout: { padding: { top: 10, bottom: 10, left: 10, right: 10 } },
    }
  }

  const shortRes = await fetch('https://quickchart.io/chart/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart: config, width: 600, height: 320, backgroundColor: '#201E1F', version: '2' }),
  })
  const shortJson = await shortRes.json()
  const shortUrl  = shortJson.url
  if (!shortUrl) throw new Error('QuickChart error: ' + JSON.stringify(shortJson))
  return shortUrl
}

async function fetchHoldersCSV() {
  const { readHolderHistory } = await import('../lib/holder-history.mjs')
  const text = await readHolderHistory()
  const lines = text.trim().split(/\r?\n/)
  if (lines.length < 2) return []
  const header = lines[0].split(',').map(s => s.trim().toLowerCase().replace(/[^a-z0-9]/g, ''))
  const dateIdx  = header.findIndex(h => /^date$|^day$/.test(h))
  const ethIdx   = header.findIndex(h => /eth/.test(h))
  const baseIdx  = header.findIndex(h => /base/.test(h))
  const solIdx   = header.findIndex(h => /sol/.test(h))
  const totalIdx = header.findIndex(h => /total/.test(h))
  const rows = []
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map(s => s.trim())
    const dstr = cols[dateIdx]
    if (!dstr) continue
    const [y, m, d] = dstr.split('-').map(Number)
    const date = new Date(y, m - 1, d)
    if (!isFinite(date.getTime())) continue
    const num = idx => idx >= 0 ? Number(cols[idx]?.replace(/[^\d.\-]/g, '')) : NaN
    const eth   = num(ethIdx)
    const base  = num(baseIdx)
    const sol   = num(solIdx)
    const total = isFinite(num(totalIdx)) ? num(totalIdx) : [eth, base, sol].filter(isFinite).reduce((a, b) => a + b, 0)
    if (!isFinite(total) || total <= 0) continue
    rows.push({ date, total, eth, base, sol })
  }
  return rows.sort((a, b) => a.date - b.date)
}

function parseRange(str) {
  if (!str) return [null, 'All Time']
  const m = str.match(/^(\d+)(d|w|m|y)$/i)
  if (!m) return [null, 'All Time']
  const n = parseInt(m[1])
  const unit = m[2].toLowerCase()
  const days = n * { d: 1, w: 7, m: 30, y: 365 }[unit]
  const names = { d: ['Day','Days'], w: ['Week','Weeks'], m: ['Month','Months'], y: ['Year','Years'] }
  const [sing, plur] = names[unit]
  return [days, `${n} ${n === 1 ? sing : plur}`]
}

async function buildChartUrl(rows, rangeLabel = 'All Time', opts = {}) {
  const { frenchText } = await import('../lib/french-chat.mjs')
  const tr = opts.french ? frenchText : text => text
  const title   = tr(`Kendu Holders - ${rangeLabel}`)
  const step    = Math.max(1, Math.floor(rows.length / 40))
  const sampled = rows.filter((_, i) => i % step === 0 || i === rows.length - 1)
  const labels  = sampled.map(r => r.date.toLocaleDateString(opts.french ? 'fr-FR' : 'en-US', { month: 'short', day: 'numeric' }))
  const data    = sampled.map(r => r.total)

  const datasets = [{
    label: tr('Holders'),
    data,
    borderColor: '#FF6B4A',
    backgroundColor: 'rgba(255,107,74,0.2)',
    borderWidth: 3,
    pointRadius: 0,
    fill: true,
    lineTension: 0.3,
    yAxisID: 'y',
  }]
  const yAxes = [{ id: 'y', position: 'left', ticks: { fontColor: '#ffffff', fontSize: 11 }, gridLines: { color: 'rgba(255,255,255,0.15)' } }]

  if (opts.mcSeries?.length) {
    datasets.push({
      label: tr('Market Cap ($M)'),
      data: sampled.map(r => {
        const mc = nearestMc(opts.mcSeries, r.date)
        return mc == null ? null : mc / 1e6
      }),
      borderColor: '#5AC8FA',
      backgroundColor: 'rgba(90,200,250,0.15)',
      borderWidth: 2,
      pointRadius: 0,
      fill: false,
      lineTension: 0.3,
      yAxisID: 'y2',
      spanGaps: true,
    })
    yAxes.push({ id: 'y2', position: 'right', scaleLabel: { display: true, labelString: 'MC ($M)', fontColor: '#5AC8FA' }, ticks: { fontColor: '#5AC8FA', fontSize: 11 }, gridLines: { display: false } })
  }

  const config = {
    type: 'line',
    data: { labels, datasets },
    options: {
      legend: { display: !!opts.mcSeries?.length, labels: { fontColor: '#ffffff' } },
      title: { display: true, text: title, fontColor: '#FF6B4A', fontSize: 14, fontStyle: 'bold' },
      scales: {
        xAxes: [{ ticks: { fontColor: '#ffffff', maxTicksLimit: 5, maxRotation: 0, fontSize: 11 }, gridLines: { color: 'rgba(255,255,255,0.15)' } }],
        yAxes,
      },
      layout: { padding: { top: 10, bottom: 10, left: 10, right: 10 } },
    }
  }

  const shortRes = await fetch('https://quickchart.io/chart/create', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chart: config, width: 600, height: 320, backgroundColor: '#201E1F', version: '2' }),
  })
  const shortJson = await shortRes.json()
  const shortUrl  = shortJson.url
  if (!shortUrl) throw new Error('QuickChart error: ' + JSON.stringify(shortJson))
  return shortUrl
}

export default async function handler(req, res) {
  if (req.query?.sendu === 'wallet') return handleSenduWalletApi(req, res)
  if (req.query?.sendu === 'action') return handleSenduActionApi(req, res)
  if (req.query?.sendu === 'direct') return handleDirectSenduApi(req, res)
  if (req.method !== 'POST') return res.status(200).send('OK')

  const { message, callback_query: callbackQuery } = req.body || {}
  if (callbackQuery && isTippingCallback(callbackQuery.data)) {
    if (String(callbackQuery.message?.chat?.id) === '-1005755443425') {
      await answerCallbackQuery(callbackQuery.id, 'Sendu est désactivé dans ce chat.', true)
      return res.status(200).send('OK')
    }
    try {
      const result = await handleTippingCallback(callbackQuery)
      await answerCallbackQuery(callbackQuery.id, result.text, result.showAlert)
    } catch (error) {
      console.error(`[sendu:callback] ${error.message}`)
      await answerCallbackQuery(callbackQuery.id, 'Sendu could not complete that action. Please try again.', true)
    }
    return res.status(200).send('OK')
  }
  if (!message?.text && !message?.caption) return res.status(200).send('OK')

  const chatId = message.chat.id
  const { isFrenchChat, frenchText } = await import('../lib/french-chat.mjs')
  const french = isFrenchChat(chatId)
  await logTrackedLinks(message, chatId)

  if (!french && tippingEnabledForChat(chatId)) {
    await observeTippingUser(message).catch(error => console.error(`[sendu:observe] ${error.message}`))
  }

  if (!message.text) return res.status(200).send('OK')

  const messageText = message.text.trim()
  const rawText = extractInlineCommand(messageText)
  if (!rawText) return res.status(200).send('OK')

  const text = rawText.toLowerCase()

  try {
    if (french && isTippingCommand(rawText)) {
      await sendMessage(chatId, 'Sendu est désactivé dans ce chat.')
    } else if (isPrivateSenduCommand(rawText, message)) {
      const result = await handlePrivateSenduCommand(rawText, message)
      if (result?.text) await sendMessage(chatId, result.text, result.options)

    } else if (isTippingCommand(rawText)) {
      const result = await handleTippingCommand({ rawText, message })
      if (result?.privateMessage) {
        const delivery = await trySendPrivateMessage(result.privateMessage)
        if (delivery.delivered && delivery.messageId && result.privateMessage.requestId) {
          await saveDirectSenduApprovalMessage(result.privateMessage.requestId, result.privateMessage.chatId, delivery.messageId)
        }
        if (!delivery.delivered) {
          await sendMessage(chatId, `${message.from.username ? `@${message.from.username}, ` : ''}I could not deliver your Kendu Sendu link privately. Open a private chat with the bot, send <code>/sendu</code>, then try again.`)
        }
      }
      if (result?.text) {
        if (result.markAnnouncementId) {
          await sendMessageChecked(chatId, result.text, result.options)
          await markDirectSenduAnnounced(result.markAnnouncementId)
          if (result.approvalMessage) {
            await notifyDirectRecipient(result.approvalMessage)
            await deleteDirectApprovalMessage(result.approvalMessage)
          }
        } else {
          await sendMessage(chatId, result.text, result.options)
        }
      }

    } else if (text.startsWith('/start') || text.startsWith('/help')) {
      await sendMessage(chatId,
        `<b>Kendu Dashboard Bot</b>\n\n` +
        `Commands:\n` +
        `/price — ETH price + Kendu MC\n` +
        `/mcap — Kendu MC\n` +
        `/hhi — Current HHI index\n` +
        `/gas — Current ETH gas fees\n` +
        `/poolgrowth [timeframe] — Uniswap V2 pool growth\n` +
        `/wen — X to MC\n` +
        `/calc — Holdings value calculator\n` +
        `/gains — Gains calculator\n` +
        `/impact — Price impact calculator\n` +
        `/holders — Holders chart\n` +
        `/volume — Volume chart\n` +
        `/snapshot — Generate 24h snapshot\n` +
        `/whalechart — Whale chart\n` +
        `/buys — Latest buys by chain\n` +
        `/smash — Latest X, Reddit, Stocktwits, and Instagram links\n` +
        `/test — passed\n` +
        `/gnx — meh\n` +
        `/gmx — /lorniko\n` +
        `/emojiid — Show custom emoji IDs\n` +
        `/remind — Set, list, or cancel reminders\n` +
        `/dashboard — Open the dashboard`
      )

    } else if (text.startsWith('/test')) {
      await sendMessage(chatId, 'passed')

    } else if (/^\/chatid(?:@\w+)?(?:\s|$)/.test(text)) {
      if (message.from?.id === 7414795595) {
        await sendMessage(chatId, `<b>Chat ID</b>\n<code>${chatId}</code>`)
      }

    } else if (text.startsWith('/gnx')) {
      await sendAnimation(chatId, 'https://kendu-dashboard.com/meh.gif')

    } else if (text.startsWith('/axl')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/AXL.JPG')

    } else if (text.startsWith('/gmx')) {
      await sendMessage(chatId, '/lorniko')
      await sendMessage(chatId, 'Good Morniko 😍')

    } else if (text.startsWith('/gulden')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/gulden.jpeg')

    } else if (text.startsWith('/whalechart')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/whalechart.jpg')

    } else if (text.startsWith('/buys')) {
      await sendMessage(chatId, await latestBuysText(french), { disable_web_page_preview: true })

    } else if (text.startsWith('/smash') || text.startsWith('/latestlinks') || text.startsWith('/links')) {
      const source = parseLatestLinksFilter(rawText)
      if (source === 'unknown') {
        await sendMessage(chatId, '<b>Usage:</b>\n/smash\n/smash x\n/smash reddit\n/smash stocktwits\n/smash instagram')
      } else {
        const result = await reminderApp('listLinks', { chatId, source, limit: 10 })
        await sendMessage(chatId, formatLatestLinks(result.links || [], source, french), { disable_web_page_preview: true, alreadyLocalized: french && Boolean(result.links?.length) })
      }

    } else if (text.startsWith('/emojiid')) {
      const entities = [...(message.entities || []), ...(message.caption_entities || [])]
      const customEmojiIds = [...new Set(entities
        .filter(entity => entity.type === 'custom_emoji' && entity.custom_emoji_id)
        .map(entity => entity.custom_emoji_id))]

      if (!customEmojiIds.length) {
        await sendMessage(chatId,
          `Send this command with a Telegram custom emoji in the same message:\n` +
          `<code>/emojiid 🪙</code>`
        )
      } else {
        await sendMessage(chatId,
          `<b>Custom Emoji ID</b>\n` +
          customEmojiIds.map(id => `<code>${id}</code>`).join('\n')
        )
      }

    } else if (text.startsWith('/remind')) {
      const toggle = parseReminderToggle(rawText)
      if (toggle?.type === 'toggle') {
        if (!canBypassReminderToggle(message)) {
          await sendMessage(chatId, "No more reminders. You animals can't be trusted.")
          return res.status(200).send('OK')
        }

        if (french) {
          await sendMessage(chatId, 'La gestion globale des rappels est réservée au chat principal.')
          return res.status(200).send('OK')
        }
        const state = await reminderApp('setEnabled', { enabled: toggle.enabled })
        await sendMessage(chatId, `Reminders are now ${state.enabled ? 'enabled' : 'disabled'}.`)
        return res.status(200).send('OK')
      }

      if (toggle?.type === 'status') {
        const state = await reminderApp('getEnabled')
        await sendMessage(chatId, `Reminders are currently ${state.enabled ? 'enabled' : 'disabled'}.`)
        return res.status(200).send('OK')
      }

      if (!remindersEnabled() && !canBypassReminderToggle(message)) {
        await sendMessage(chatId, "No more reminders. You animals can't be trusted.")
        return res.status(200).send('OK')
      }

      const state = await reminderApp('getEnabled')
      if (!state.enabled && !canBypassReminderToggle(message)) {
        await sendMessage(chatId, "No more reminders. You animals can't be trusted.")
        return res.status(200).send('OK')
      }

      const reminder = parseReminder(french ? normalizeFrenchReminder(rawText) : rawText, chatId, message)
      if (french && reminder.type === 'scheduled') {
        reminder.reminder.message = reminder.reminder.message.replace(/^<b>Reminder:<\/b>/, '<b>Rappel :</b>')
      }

      if (reminder.type === 'direct') {
        await sendMessage(chatId, reminder.message, { alreadyLocalized: true })
      } else if (reminder.type === 'scheduled') {
        const saved = await reminderApp('schedule', { reminder: reminder.reminder })
        await sendMessage(chatId,
          `<b>Reminder set.</b>\n` +
          `ID: <code>${escapeHTML(saved.id || reminder.reminder.id)}</code>\n` +
          `When: ${escapeHTML(formatReminderTime(reminder.dueAt, french))}`
        )
      } else if (reminder.type === 'list') {
        const list = await reminderApp('list', { chatId })
        if (!list.reminders?.length) {
          await sendMessage(chatId, 'No pending reminders for this chat.')
        } else {
          const lines = list.reminders.slice(0, 10).map(item =>
            `<code>${escapeHTML(item.id)}</code> — ${escapeHTML(formatReminderTime(item.dueAt, french))}\n${escapeHTML(item.preview)}`
          )
          await sendMessage(chatId, `<b>${french ? 'Rappels en attente :' : 'Pending reminders:'}</b>\n${lines.join('\n\n')}`, { alreadyLocalized: french })
        }
      } else if (reminder.type === 'cancel') {
        if (!canBypassReminderToggle(message)) {
          await sendMessage(chatId, "No more reminders. You animals can't be trusted.")
          return res.status(200).send('OK')
        }

        const cancelled = await reminderApp('cancel', { chatId, id: reminder.id })
        await sendMessage(chatId, cancelled.cancelled ? `Cancelled reminder <code>${escapeHTML(reminder.id)}</code>.` : `No pending reminder found for <code>${escapeHTML(reminder.id)}</code>.`)
      } else {
        await sendMessage(chatId, french ? '<b>Utilisation :</b>\n/remind chat dans 10 minutes faire ceci\n/remind @user dans 1 jour faire ceci\n/remind list' : reminderUsage())
      }

    } else if (text.startsWith('/price')) {
      const { ethPrice, ethChange, kenduChange } = await getPrice()
      const mc = await getMCap()
      const fmtChange = c => c == null ? '' : ` ${c > 0 ? '▲' : '▼'} ${Math.abs(c).toFixed(2)}% (24h)`
      const ethStr = ethPrice != null ? `$${ethPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—'
      await sendMessage(chatId,
        `<b>ETH Price</b>\n${ethStr}${fmtChange(ethChange)}\n\n` +
        `<b>Kendu Market Cap</b>\n${fmt(mc)}${fmtChange(kenduChange)}`
      )

    } else if (text.startsWith('/mcap')) {
      const { kenduChange } = await getPrice()
      const mc = await getMCap()
      const fmtChange = c => c == null ? '' : ` ${c > 0 ? '▲' : '▼'} ${Math.abs(c).toFixed(2)}% (24h)`
      await sendMessage(chatId, `<b>Kendu Market Cap</b>\n${fmt(mc)}${fmtChange(kenduChange)}`)

    } else if (text.startsWith('/poolgrowth')) {
      const range = parsePoolGrowthRange(rawText)
      if (range === undefined) {
        await sendMessage(chatId, '<b>Usage:</b>\n/poolgrowth\n/poolgrowth 1d\n/poolgrowth 1w\n/poolgrowth 2m\n/poolgrowth 1y')
        return res.status(200).send('OK')
      }
      const growth = await getPoolGrowth(range?.days)
      const multiplier = growth.multiplier >= 100 ? growth.multiplier.toFixed(0) : growth.multiplier >= 10 ? growth.multiplier.toFixed(1) : growth.multiplier.toFixed(2)
      const amount = value => value.toLocaleString('en-US', { maximumFractionDigits: 2 })
      const pct = Math.abs(growth.wethChange).toLocaleString('en-US', { maximumFractionDigits: range ? 1 : 0 })
      const direction = growth.wethChange >= 0 ? 'increase' : 'decrease'
      const period = range ? `over the past ${range.label}` : 'since its inception'
      const depthMultiplier = Math.abs(growth.depthChange) < 1
        ? growth.depthMultiplier.toFixed(3)
        : growth.depthMultiplier >= 10 ? growth.depthMultiplier.toFixed(1) : growth.depthMultiplier.toFixed(2)
      const depthPct = Math.abs(growth.depthChange).toLocaleString('en-US', { maximumFractionDigits: 1 })
      const depthDirection = growth.depthChange >= 0 ? 'increase' : 'decrease'
      await sendMessage(chatId,
        `The KENDU Uniswap V2 liquidity pool has ${growth.wethChange >= 0 ? 'grown' : 'changed'} from ${amount(growth.startingWeth)} ETH to ${amount(growth.currentWeth)} ETH, ` +
        `a <b>${multiplier}x</b> [${pct}%] ${direction} ${period}.\n\n` +
        `<b>Depth at today's price:</b> ${amount(growth.adjustedStartingWeth)} ETH → ${amount(growth.currentWeth)} ETH\n` +
        `<b>${depthMultiplier}x</b> [${depthPct}%] ${depthDirection} ${period}.`
      )

    } else if (text.startsWith('/holders')) {
      const parts = text.split(/\s+/).slice(1)
      const wantsPrice = parts[parts.length - 1] === 'price'
      if (wantsPrice) parts.pop()
      const [rangeDays, rangeLabel] = parseRange(parts[0])

      const rows = await fetchHoldersCSV()
      if (!rows.length) { await sendMessage(chatId, 'Error loading holder data.'); return res.status(200).send('OK') }

      const latest = rows[rows.length - 1]
      const cutoff = rangeDays ? Date.now() - rangeDays * 86400000 : null
      const rangeRows = cutoff ? rows.filter(r => r.date.getTime() >= cutoff) : rows
      const first = rangeRows[0] ?? rows[0]

      const dTotal = latest.total - first.total
      const dEth   = isFinite(latest.eth)  && isFinite(first.eth)  ? latest.eth  - first.eth  : null
      const dBase  = isFinite(latest.base) && isFinite(first.base) ? latest.base - first.base : null
      const dSol   = isFinite(latest.sol)  && isFinite(first.sol)  ? latest.sol  - first.sol  : null

      const sign = n => n >= 0 ? `+${n.toLocaleString()}` : n.toLocaleString()

      const deltaLine = rangeDays == null ? '' :
        `\nΔ ${rangeLabel}: ${sign(dTotal)}` +
        (dEth  != null ? `  ETH ${sign(dEth)}`  : '') +
        (dBase != null && dBase !== 0 ? `  Base ${sign(dBase)}` : '') +
        (dSol  != null && dSol  !== 0 ? `  Sol ${sign(dSol)}`  : '')

      const caption =
        `<b>Total Holders: ${latest.total.toLocaleString()}</b>\n` +
        `ETH: ${isFinite(latest.eth) ? latest.eth.toLocaleString() : '—'}  ` +
        `Base: ${isFinite(latest.base) && latest.base > 0 ? latest.base.toLocaleString() : '—'}  ` +
        `Sol: ${isFinite(latest.sol) && latest.sol > 0 ? latest.sol.toLocaleString() : '—'}` +
        deltaLine

      let mcSeries = null
      if (wantsPrice) {
        const spanDays = Math.ceil((Date.now() - rangeRows[0].date.getTime()) / 86400000) + 2
        const mcDays = Math.min(365, Math.max(7, rangeDays || spanDays))
        mcSeries = await getVolumeCandles(mcDays).catch(() => [])
      }

      const chartUrl = await buildChartUrl(rangeRows, rangeLabel, { mcSeries, french })
      await sendPhoto(chatId, chartUrl, caption)

    } else if (text.startsWith('/gas') || text.startsWith('/gwei')) {
      const gas = await getGas()
      await sendMessage(chatId,
        `<b>Current Gas Fees</b>\n` +
        `Fast: ${gas.fast.toFixed(2)} GWEI\n` +
        `Std: ${gas.standard.toFixed(2)} GWEI\n` +
        `Eco: ${gas.eco.toFixed(2)} GWEI`
      )

    } else if (text.startsWith('/hhi')) {
      const hhi = await getHHI()
      const level = hhiLabel(hhi)
      await sendMessage(chatId, `<b>HHI Concentration:</b> ${french ? ({ Low: 'Faible', Moderate: 'Modérée', High: 'Élevée' }[level] || level) : level}\n${hhi.toFixed(0)}/10,000`)

    } else if (text.startsWith('/volume')) {
      const parts = text.split(/\s+/).slice(1)
      const wantsPrice = parts[parts.length - 1] === 'price'
      if (wantsPrice) parts.pop()
      const [parsedDays, parsedLabel] = parseRange(parts[0])

      if (parsedDays != null && parsedDays > 180) {
        await sendMessage(chatId, '180D max for /volume.')
        return res.status(200).send('OK')
      }

      const days = Math.max(7, parsedDays ?? 180)
      const rangeLabel = parsedDays != null ? parsedLabel : '180 Days'

      const [candles, total24h] = await Promise.all([getVolumeCandles(days), getVolume24h()])
      if (!candles.length) { await sendMessage(chatId, 'Error loading volume data.'); return res.status(200).send('OK') }

      const totalRange = candles.reduce((a, c) => a + c.vol, 0)
      const caption =
        `<b>Volume (${rangeLabel})</b>\n` +
        `24H: ${fmt(total24h)}\n` +
        `Total: ${fmt(totalRange)}`

      const chartUrl = await buildVolumeChartUrl(candles, rangeLabel, { overlayMc: wantsPrice, french })
      await sendPhoto(chatId, chartUrl, caption)

    } else if (text.startsWith('/snapshot')) {
      const imgRes = await fetch('https://kendu-dashboard.com/api/snapshot-image' + (french ? '?lang=fr' : ''))
      if (!imgRes.ok) throw new Error('Snapshot render failed')
      const buf = await imgRes.arrayBuffer()
      const form = new FormData()
      form.append('chat_id', String(chatId))
      form.append('photo', new Blob([buf], { type: 'image/png' }), 'kendu-snapshot.png')
      await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: 'POST', body: form })

    } else if (text.startsWith('/calc')) {
      const parts = text.split(/\s+/).slice(1)
      const input = parts[0]?.toLowerCase()
      const tierMatch = input ? TIERS.find(t =>
        t.name.toLowerCase() === input ||
        t.name.toLowerCase() === `kendu ${input}` ||
        `kendu ${t.name.toLowerCase()}` === input
      ) : null
      const tokens   = tierMatch ? tierMatch.min : parseTokens(input)
      const targetMC = parseMC(parts[1])

      if (!tokens) {
        await sendMessage(chatId,
          `<b>Usage:</b>\n/calc [token amount] — e.g. /calc 500M\n/calc [token amount] [target MC] — e.g. /calc 500M 1B\n/calc [tier] — e.g. /calc whale`
        )
      } else {
        const mc = await getMCap()
        const pricePerToken = mc / SUPPLY
        const currentValue  = tokens * pricePerToken
        const currentTier   = tierFor(tokens)

        const lines = [
          `<b>Holding:</b> ${tokens >= 1e9 ? (tokens / 1e9).toFixed(2) + 'B' : (tokens / 1e6).toFixed(2) + 'M'} tokens`,
          `<b>Current MC:</b> ${fmt(mc)}`,
          `<b>Current value:</b> ${fmt(currentValue)}`,
          `<b>Tier:</b> ${currentTier?.name ?? '—'}`,
        ]

        if (targetMC) {
          const targetValue = tokens * (targetMC / SUPPLY)
          const multiplier  = targetValue / currentValue
          lines.push(``)
          lines.push(`<b>Target MC:</b> ${fmt(targetMC)}`)
          lines.push(`<b>Value @ target:</b> ${fmt(targetValue)}`)
          lines.push(`<b>Multiplier:</b> ${multiplier.toFixed(2)}x`)
        }

        await sendMessage(chatId, lines.join('\n'))
      }

    } else if (text.startsWith('/gains')) {
      const parts = text.split(/\s+/).slice(1)
      const invested = parseMC(parts[0])
      const buyMC    = parseMC(parts[1])

      const hasSuffix = /[kmbt]$/i.test(parts[0] || '') && /[kmbt]$/i.test(parts[1] || '')

      if (!invested || !buyMC || !hasSuffix) {
        await sendMessage(chatId,
          `<b>Usage:</b> /gains [dollar amount] [buy MC]\n` +
          `E.g. /gains 500 2.5M\n` +
          `E.g. /gains 1K 500K\n\n` +
          `Both values must include a unit (K, M, B)`
        )
      } else {
        const currentMC  = await getMCap()
        const multiplier = currentMC / buyMC
        const value      = invested * multiplier
        const pnl        = value - invested
        const pnlSign    = pnl >= 0 ? '+' : ''
        const fmtUSD     = n => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

        await sendMessage(chatId,
          `<b>Gains Calculator</b>\n\n` +
          `<b>Invested:</b> ${fmtUSD(invested)}\n` +
          `<b>Buy MC:</b> ${fmt(buyMC)}\n` +
          `<b>Current MC:</b> ${fmt(currentMC)}\n\n` +
          `<b>Multiplier:</b> ${multiplier.toFixed(2)}x (${pnlSign}${((multiplier - 1) * 100).toFixed(0)}%)\n` +
          `<b>Current value:</b> ${fmtUSD(value)}\n` +
          `<b>PNL:</b> ${pnlSign}${fmtUSD(pnl)}`
        )
      }

    } else if (text.startsWith('/why')) {
      await sendMessage(chatId, 'Because fuck you, thats why.')

    } else if (text.startsWith('/wen')) {
      const parts = text.split(/\s+/).slice(1)
      const targetMC = parseMC(parts[0])
      const hasSuffix = /[kmbt]$/i.test(parts[0] || '')

      if (!parts[0] || !targetMC || !hasSuffix) {
        await sendMessage(chatId, 'Everybody asks wen, but nobody asks /why')
      } else {
        const currentMC  = await getMCap()
        const multiplier = targetMC / currentMC
        await sendMessage(chatId, `${multiplier.toFixed(2)}x until ${fmt(targetMC)}`)
      }

    } else if (text.startsWith('/approve')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/APPROVED.jpg', '')
    } else if (text.startsWith('/certify')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/CERTIFIED.jpg', '')
    } else if (text.startsWith('/true')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/TRUE.jpg', '')
    } else if (text.startsWith('/maybe')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/MAYBE.jpg', '')
    } else if (text.startsWith('/deny')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/DENIED.jpg', '')
    } else if (text.startsWith('/false')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/FALSE.jpg', '')
    } else if (text.startsWith('/ctoshi')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/ctoshi.jpg', '@C_toshi')

    } else if (text.startsWith('/duderino')) {
      await sendMessage(chatId, 'Please accept my apology.')

    } else if (text.startsWith('/chad')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/CHAD.JPG', '')
    } else if (text.startsWith('/shakira')) {
      await sendPhoto(chatId, 'https://kendu-dashboard.com/shakira.webp', '')
    } else if (text.startsWith('/lorniko')) {
      await sendMessage(chatId, 'Good Morniko 😍')

    } else if (text.startsWith('/sofinished')) {
      await sendMessage(chatId, 'soSmart')

    } else if (text.startsWith('/cliff')) {
      await sendMessage(chatId, 'Spicy Chad.')

    } else if (text.startsWith('/impact')) {
      const args = text.replace('/impact', '').trim()
      const isMCMode = args.startsWith('mc ')
      const amtStr   = isMCMode ? args.slice(3).trim() : args
      const amt      = parseMC(amtStr)

      if (!amtStr || !amt) {
        await sendMessage(chatId,
          `<b>Usage:</b>\n/impact [buy amount] — e.g. /impact 50k\n/impact mc [target MC] — e.g. /impact mc 1b`
        )
      } else {
        const { currentMC, liquidity, effLiq } = await getImpactData()
        if (!currentMC || !effLiq) throw new Error('Could not fetch market data')
        const price = currentMC / SUPPLY

        if (isMCMode) {
          const required = impactRequiredBuy(currentMC, effLiq, amt)
          if (!required || required <= 0) {
            await sendMessage(chatId, `Target MC must be higher than current MC (${fmt(currentMC)}).`)
          } else {
            const { pctChange } = impactCalcMC(currentMC, effLiq, required)
            await sendMessage(chatId,
              `<b>Price Impact — Target MC</b>\n\n` +
              `Current MC: <b>${fmt(currentMC)}</b>\n` +
              `Target MC: <b>${fmt(amt)}</b> <i>(+${pctChange.toFixed(1)}%)</i>\n\n` +
              `Required Buy: <b>${fmt(required)}</b>`
            )
          }
        } else {
          const { newMC, pctChange } = impactCalcMC(currentMC, effLiq, amt)
          const CHAIN_NAMES = { eth: 'ETH', base: 'BASE', sol: 'SOL' }
          const chainLines = ['eth', 'base', 'sol'].map(chain => {
            const liq = liquidity[chain]
            if (!liq) return null
            const received = impactTokens(liq, price, amt)
            const slippage = amt / (liq / 2 + amt) * 100
            const tokStr   = received >= 1e9 ? (received / 1e9).toFixed(2) + 'B'
                           : received >= 1e6 ? (received / 1e6).toFixed(2) + 'M'
                           : received.toFixed(0)
            return `${CHAIN_NAMES[chain]}: <b>${tokStr} KENDU</b> (${slippage.toFixed(2)}% slip)`
          }).filter(Boolean)

          await sendMessage(chatId,
            `<b>Price Impact — Buy ${fmt(amt)}</b>\n\n` +
            `Current MC: <b>${fmt(currentMC)}</b>\n` +
            `New MC: <b>${fmt(newMC)}</b> <i>(+${pctChange.toFixed(1)}%)</i>\n\n` +
            `<b>Tokens Received:</b>\n` +
            chainLines.join('\n')
          )
        }
      }

    } else if (text.startsWith('/kenduwood')) {
      await sendMessage(chatId, '3D Printed Chad.')

    } else if (text.startsWith('/wafe')) {
      await sendMessage(chatId, 'The Kendu wafe starts with small volume increases')

    } else if (text.startsWith('/bad') || text.startsWith('/seejoshnudes')) {
      const mp4 = await fetch('https://kendu-dashboard.com/api/video')
      const buf = await mp4.arrayBuffer()
      const form = new FormData()
      form.append('chat_id', String(chatId))
      form.append('animation', new Blob([buf], { type: 'video/mp4' }), 'modern-family.mp4')
      await fetch(`https://api.telegram.org/bot${TOKEN}/sendAnimation`, { method: 'POST', body: form })

    } else if (text.startsWith('/nadine')) {
      const nadineRes = await fetch('https://kendu-dashboard.com/nadine.png')
      const nadineBuf = await nadineRes.arrayBuffer()
      const nadineForm = new FormData()
      nadineForm.append('chat_id', String(chatId))
      nadineForm.append('photo', new Blob([nadineBuf], { type: 'image/png' }), 'nadine.png')
      nadineForm.append('caption', '')
      await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, { method: 'POST', body: nadineForm })

    } else if (text.startsWith('/marketing')) {
      await sendMessage(chatId, 'Please DM @soFinished with all marketing inquiries.')

    } else if (text.startsWith('/meaningoflife')) {
      await sendMessage(chatId, '42.')

    } else if (text.startsWith('/dc_300')) {
      await sendMessage(chatId, 'The Man. The Myth. The Legend.')

    } else if (text.startsWith('/dashboard')) {
      await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: french ? '<b>Tableau de bord Kendu</b>' : '<b>Kendu Dashboard</b>',
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: [[
              { text: french ? '🚀 Ouvrir le tableau de bord' : '🚀 Open Dashboard', web_app: { url: 'https://kendu-dashboard.com' } }
            ]]
          }
        })
      })
    }
  } catch (e) {
    if (french) console.error('French command failed:', e.message)
    await sendMessage(chatId, french ? 'Une erreur est survenue. Veuillez réessayer.' : `Error: ${e.message}`)
  }

  res.status(200).send('OK')
}

async function handleSenduWalletApi(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

  const { action, token, address, signature } = req.body || {}
  if (typeof token !== 'string' || token.length < 32 || token.length > 128) {
    return res.status(400).json({ error: 'Invalid or expired wallet-link request' })
  }

  try {
    if (action === 'challenge') {
      return res.status(200).json(await createWalletChallenge(token, address))
    }
    if (action === 'verify') {
      return res.status(200).json(await completeWalletLink(token, address, signature))
    }
    return res.status(400).json({ error: 'Unknown Sendu action' })
  } catch (error) {
    console.error(`[sendu:api:${action || 'unknown'}] ${error.message}`)
    return res.status(400).json({ error: error.message || 'Sendu wallet linking failed' })
  }
}

async function handleSenduActionApi(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const { action, token, address, amount, signature, txHash, type } = req.body || {}
    if (!token || !action) return res.status(400).json({ error: 'Missing Sendu action request' })
    if (type === 'details') return res.status(200).json(await getSenduAction(token, action))
    if (action === 'deposit' && type === 'complete') return res.status(200).json(await completeSenduDeposit(token, txHash))
    if (action === 'withdraw' && type === 'challenge') return res.status(200).json(await createWithdrawalChallenge(token, address, amount))
    if (action === 'withdraw' && type === 'complete') return res.status(200).json(await completeSenduWithdrawal(token, address, signature))
    return res.status(400).json({ error: 'Unsupported Sendu action' })
  } catch (error) {
    console.error(`[sendu:action] ${error.message}`)
    return res.status(400).json({ error: error.message || 'Sendu action failed' })
  }
}

async function handleDirectSenduApi(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })
  try {
    const { token, txHash, type } = req.body || {}
    if (typeof token !== 'string' || token.length < 32 || token.length > 128) return res.status(400).json({ error: 'Invalid Kendu Sendu request' })
    if (type === 'details') return res.status(200).json(await getDirectSendu(token))
    if (type === 'complete') {
      const completed = await completeDirectSendu(token, txHash)
      if (!completed.announced_at) {
        try {
          await sendMessageChecked(completed.chat_id, directAnnouncementText(completed), { link_preview_options: { is_disabled: true } })
          await markDirectSenduAnnounced(completed.id)
        } catch (error) {
          console.error(`[sendu:announcement] request=${completed.id} chat=${completed.chat_id} ${error.message}`)
          return res.status(503).json({ error: 'The transfer is verified, but the public announcement is still pending. Retrying now.' })
        }
      }
      await notifyDirectRecipient(completed)
      await deleteDirectApprovalMessage(completed)
      return res.status(200).json({ amount: completed.amount, txHash: completed.tx_hash })
    }
    return res.status(400).json({ error: 'Unsupported Kendu Sendu action' })
  } catch (error) {
    console.error(`[sendu:direct] ${error.message}`)
    return res.status(400).json({ error: error.message || 'Kendu Sendu failed' })
  }
}
