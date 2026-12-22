import { createScene } from './scene/scene.js'
import { setWords } from './scene/words.js'

const canvas = document.getElementById('office-canvas')
const stage = canvas?.closest('.stage')

if (canvas && stage) {
  const isTr = (document.documentElement.lang || '').toLowerCase().startsWith('tr')
  if (isTr) {
    const words = {
      'the handoff table': 'devir masası',
      'a colleague': 'bir çalışma arkadaşı',
      'For {name}': '{name} için',
      '{n} rule carried': '{n} kural taşındı',
      '{n} rules carried': '{n} kural taşındı',
    }
    const t = (text, vars = {}) => (words[text] ?? text).replace(/\{(\w+)\}/g, (all, k) => vars[k] ?? all)
    setWords({ t, tn: (one, many, n) => t(n === 1 ? one : many, { n }), locale: () => 'tr' })
  }
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')

  const copy = isTr
    ? {
        project: 'Ödeme',
        tasks: [
          ['Ödeme formunu yenile', 'Kart doğrulama ekleniyor', 'Arayüz testleri çalışıyor'],
          ['İade akışını düzelt', 'Tekillik anahtarı yazılıyor', 'Kopya ödeme test ediliyor'],
          ['Yayın kontrolü yap', 'Fatura önizlemesi okunuyor', 'Kontrol listesi işleniyor'],
          ['Erişilebilirlik bakımı', 'Odak sırası kontrol ediliyor', 'Kontrast ölçülüyor'],
          ['Komut satırı notu', 'Özet çıkarılıyor', 'Belgeler güncelleniyor'],
          ['Hata kayıtları', 'Tekrarlar gruplanıyor', 'Çözüm doğrulanıyor'],
        ],
        errands: [
          ['codex', 'claude', 'Ödeme tekrarlarını tamamla', 'Fatura tablosuna asla dokunma.'],
          ['claude', 'antigravity', 'Makbuzları kontrol et', 'Gerçek müşteriye e-posta gönderme.'],
          ['antigravity', 'gemini', 'Ekran okuyucu etiketleri', ''],
          ['opencode', 'codex', 'Tekrar testlerini ekle', 'Fatura tablosuna asla dokunma.'],
        ],
      }
    : {
        project: 'Checkout',
        tasks: [
          ['Rebuild payment form', 'Adding card validation', 'Running layout checks'],
          ['Fix payment retries', 'Adding idempotency key', 'Testing duplicate charges'],
          ['Run launch checks', 'Checking receipt preview', 'Walking through checklist'],
          ['Accessibility pass', 'Checking focus order', 'Verifying contrast'],
          ['Release notes', 'Summarizing changes', 'Updating project notes'],
          ['Error triage', 'Grouping failed retries', 'Verifying fix'],
        ],
        errands: [
          ['codex', 'claude', 'Finish checkout retries', 'Never touch the billing table.'],
          ['claude', 'antigravity', 'Check receipt emails', 'Do not email real customers.'],
          ['antigravity', 'gemini', 'Review screen reader labels', ''],
          ['opencode', 'codex', 'Add retry tests', 'Never touch the billing table.'],
        ],
      }

  const cwd = '/office/checkout'
  // A phone has room for three people who can be seen and read, not for six.
  const phone = matchMedia('(max-width: 700px)')
  const crew = ['ho-claude', 'ho-codex', 'ho-antigravity']
  const roster = [
    { id: 'ho-claude', vendor: 'claude', name: 'Claude Code', role: 'Main session', parentId: null },
    { id: 'ho-claude-sub', vendor: 'claude', name: 'Ada', role: 'Sub-agent', parentId: 'ho-claude' },
    { id: 'ho-codex', vendor: 'codex', name: 'Codex', role: 'Main session', parentId: null },
    { id: 'ho-antigravity', vendor: 'antigravity', name: 'Antigravity', role: 'Main session', parentId: null },
    { id: 'ho-gemini', vendor: 'gemini', name: 'Gemini CLI', role: 'Main session', parentId: null },
    { id: 'ho-opencode', vendor: 'opencode', name: 'OpenCode', role: 'Main session', parentId: null },
  ]

  const agentByVendor = (vendor) => roster.find((a) => a.vendor === vendor && !a.parentId)?.id || roster[0].id

  let scene = null
  let sceneReduced = null
  let timer = 0
  let inView = true
  let stepIndex = 0
  let errandIndex = 1
  let handoffSeq = 1
  let openId = null
  let acceptedId = 'h-init'

  const handoffs = [
    {
      id: 'h-init',
      from: 'codex',
      fromAgentId: 'ho-codex',
      to: 'claude',
      acceptedBy: 'claude',
      status: 'accepted',
      title: copy.errands[0][2],
      cwd,
      rules: copy.errands[0][3] ? [{ id: 'r-init', text: copy.errands[0][3], released: false }] : [],
    },
  ]

  const buildState = () => {
    const now = Date.now()
    return {
      now,
      memoryCount: 12,
      agents: roster.flatMap((agent, i) => {
        const seat = crew.indexOf(agent.id)
        if (phone.matches && seat < 0) return []
        const lines = copy.tasks[i]
        const text = lines[1 + ((stepIndex + i) % (lines.length - 1))]
        const quiet = phone.matches && seat !== stepIndex % crew.length
        return {
          ...agent,
          name: phone.matches ? agent.name.replace(' Code', '') : agent.name,
          cwd,
          project: copy.project,
          task: lines[0],
          now: quiet ? '' : text,
          status: 'working',
          lastAt: now,
        }
      }),
      handoffs: handoffs.map((h) => ({ ...h, rules: h.rules.map((r) => ({ ...r })) })),
    }
  }

  const advance = () => {
    stepIndex += 1
    if (openId) {
      const card = handoffs.find((h) => h.id === openId)
      if (card) {
        card.status = 'accepted'
        card.acceptedBy = card.to
        acceptedId = card.id
      }
      openId = null
    } else {
      if (acceptedId) {
        const prev = handoffs.find((h) => h.id === acceptedId)
        if (prev) prev.status = 'done'
      }
      const errands = phone.matches ? copy.errands.slice(0, 2) : copy.errands
      const [from, to, title, ruleText] = errands[errandIndex % errands.length]
      errandIndex += 1
      handoffSeq += 1
      const id = `h-${handoffSeq}`
      handoffs.push({
        id,
        from,
        fromAgentId: agentByVendor(from),
        to,
        acceptedBy: null,
        status: 'open',
        title,
        cwd,
        rules: ruleText ? [{ id: `r-${handoffSeq}`, text: ruleText, released: false }] : [],
      })
      openId = id
      while (handoffs.length > 6) handoffs.shift()
    }
    scene?.setState(buildState())
  }

  const stopTimer = () => {
    if (timer) {
      clearTimeout(timer)
      timer = 0
    }
  }

  const scheduleNext = (delay) => {
    stopTimer()
    timer = setTimeout(() => {
      timer = 0
      if (!scene || reduce.matches || !inView || document.hidden) return
      advance()
      scheduleNext(openId ? 4400 : 5000)
    }, delay)
  }

  const destroyScene = () => {
    stopTimer()
    if (scene) {
      scene.destroy()
      scene = null
      sceneReduced = null
    }
  }

  const sync = () => {
    if (reduce.matches) {
      stopTimer()
      if (!scene || sceneReduced !== true) {
        if (scene) scene.destroy()
        scene = createScene(canvas, { theme: 'light', reducedMotion: true })
        sceneReduced = true
        scene.setState(buildState())
      }
      return
    }
    if (!inView || document.hidden) {
      destroyScene()
      return
    }
    if (!scene || sceneReduced !== false) {
      if (scene) scene.destroy()
      scene = createScene(canvas, { theme: 'light', reducedMotion: false })
      sceneReduced = false
      scene.setState(buildState())
      scheduleNext(openId ? 4200 : 1800)
    }
  }

  const observer = new IntersectionObserver(
    (entries) => {
      inView = entries.some((e) => e.isIntersecting)
      sync()
    },
    { threshold: 0.02 },
  )
  observer.observe(stage)

  document.addEventListener('visibilitychange', sync)
  reduce.addEventListener('change', sync)
  phone.addEventListener('change', () => scene?.setState(buildState()))

  sync()
}
