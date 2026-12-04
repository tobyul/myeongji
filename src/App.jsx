import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { api, categories, safeHtml, themeOptions } from './api.js'

const routeNow = () => `${location.hash || '#/'}`.slice(1) || '/'
const icon = { '음식/카페': '☕', '생활/편의': '🧺', '교육/건강': '🌿', '기타': '✨' }
// mssql returns the stored wall-clock time tagged as UTC, so read it back in UTC to avoid a +9h day shift.
const date = (value) => value ? new Date(value).toLocaleDateString('ko-KR', { timeZone: 'UTC' }) : ''
const safeSiteUrl = (value) => /^https?:\/\//i.test(value || '') ? value : ''
const escapeAttribute = (value) => String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const readAuth = () => ({ token: localStorage.getItem('auth_token'), username: localStorage.getItem('username'), role: localStorage.getItem('role') || 'user' })

function App() {
  const [route, setRoute] = useState(routeNow)
  const [auth, setAuth] = useState(readAuth)
  const [theme, setTheme] = useState(document.documentElement.dataset.theme || 'spring')
  const [toast, setToast] = useState('')

  useEffect(() => {
    const change = () => setRoute(routeNow())
    addEventListener('hashchange', change)
    return () => removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    const syncTheme = (event) => setTheme(event.detail)
    addEventListener('site-theme-change', syncTheme)
    return () => removeEventListener('site-theme-change', syncTheme)
  }, [])
  useEffect(() => {
    const expired = () => { setAuth(readAuth()); setToast('로그인이 만료되었어요. 다시 로그인해 주세요.'); location.hash = '/login' }
    addEventListener('auth-expired', expired)
    return () => removeEventListener('auth-expired', expired)
  }, [])
  useEffect(() => {
    const timer = setTimeout(() => setToast(''), 3500)
    return () => clearTimeout(timer)
  }, [toast])

  const notify = useCallback((message) => setToast(message), [])
  const go = useCallback((path) => { location.hash = path }, [])
  const logout = useCallback(() => {
    localStorage.removeItem('auth_token')
    localStorage.removeItem('username')
    localStorage.removeItem('role')
    setAuth(readAuth())
    go('/')
  }, [go])

  async function changeTheme(value) {
    setTheme(value)
    document.documentElement.dataset.theme = value
    localStorage.setItem('current_theme', value)
    try {
      await api('/api/theme', { method: 'POST', body: JSON.stringify({ theme: value }) })
      notify('테마를 저장했어요.')
    } catch (error) { notify(`화면에는 적용했지만 저장하지 못했어요: ${error.message}`) }
  }

  const page = useMemo(() => {
    if (route === '/') return <Home />
    if (route === '/login') return <Login go={go} notify={notify} onLogin={() => setAuth(readAuth())} />
    if (route === '/register') return <Register />
    // UX only: the API still enforces auth; this just avoids showing empty admin shells.
    if (!auth.token) return <Login go={go} notify={notify} onLogin={() => setAuth(readAuth())} />
    if (['/stores', '/events', '/users'].includes(route) && auth.role !== 'admin') return <Dashboard auth={auth} go={go} />
    if (route === '/dashboard') return <Dashboard auth={auth} go={go} />
    if (route === '/password') return <PasswordForm go={go} notify={notify} />
    if (route === '/stores') return <StoreList admin go={go} />
    if (route === '/my-stores') return <StoreList go={go} />
    if (route === '/events') return <EventList admin go={go} />
    if (route === '/my-events') return <EventList go={go} />
    if (route === '/users') return <Users notify={notify} />
    // key={route}: a fresh form per record, since the inputs only read their default values once.
    if (route === '/store/new' || route.startsWith('/store/')) return <StoreForm key={route} route={route} auth={auth} go={go} notify={notify} />
    if (route === '/event/new' || route.startsWith('/event/')) return <EventForm key={route} route={route} auth={auth} go={go} notify={notify} />
    return <Home />
  }, [route, auth, go, notify])

  return <>
    <Header auth={auth} theme={theme} onTheme={changeTheme} onLogout={logout} />
    <main className="page-shell">{page}</main>
    <footer className="footer"><a href="#/">이웃점빵</a><span>명지 국제자유방 · 우리 동네 가게를 응원합니다</span><small>© 2025 삼정더베스트/록커. All Rights Reserved.</small><a href="#/login">관리자</a></footer>
    {toast && <div className="toast" role="status">{toast}</div>}
  </>
}

function Header({ auth, theme, onTheme, onLogout }) {
  return <header className="topbar"><a href="#/" className="brand"><img src={`${import.meta.env.BASE_URL}images/logo.png`} alt="" /><span>이웃점빵<small>동네 가게 안내</small></span></a><nav className="nav-links"><a href="#/">가게 찾기</a>{auth.token && <a href="#/dashboard">관리</a>}</nav><div className="nav-actions">{auth.role === 'admin' && <select aria-label="테마 선택" value={theme} onChange={e => onTheme(e.target.value)}>{themeOptions.map(t => <option key={t} value={t}>{({ spring:'봄',summer:'여름',autumn:'가을',winter:'겨울',dark:'다크' })[t]} 테마</option>)}</select>}{auth.token ? <><span className="user-label">{auth.username}</span><button className="button quiet small" onClick={onLogout}>로그아웃</button></> : <a className="button quiet small" href="#/login">로그인</a>}</div></header>
}

function Home() {
  const [stores, setStores] = useState([]), [events, setEvents] = useState([]), [recent, setRecent] = useState([])
  const [category, setCategory] = useState('전체'), [term, setTerm] = useState(''), [loading, setLoading] = useState(true), [error, setError] = useState('')
  const [stats, setStats] = useState(null), [page, setPage] = useState(1)
  const fetchStores = useCallback(async (cat = category, query = term) => {
    setLoading(true); setError(''); setPage(1)
    const path = query.trim() ? `/api/stores/search?term=${encodeURIComponent(query.trim())}` : cat === '전체' ? '/api/stores' : `/api/stores/category?name=${encodeURIComponent(cat)}`
    try { setStores(await api(path)) } catch (e) { setError(e.message); setStores([]) } finally { setLoading(false) }
  }, [category, term])
  useEffect(() => {
    fetchStores('전체', '')
    api('/api/stores/events').then(setEvents).catch(() => setEvents([]))
    api('/api/stores/recent?limit=3').then(setRecent).catch(() => setRecent([]))
    api('/api/visitor/stats').then(setStats).catch(() => {})
    const sessionKey = 'visitorSessionId'
    const last = Number(sessionStorage.getItem('lastActivityTime') || 0)
    let session = sessionStorage.getItem(sessionKey)
    if (!session || Date.now() - last > 30 * 60 * 1000) {
      session = crypto.randomUUID?.() || `${Date.now()}-${Math.random()}`
      sessionStorage.setItem(sessionKey, session)
      api('/api/visitor/log', { method: 'POST', body: JSON.stringify({ sessionId: session, pageUrl: location.href, userAgent: navigator.userAgent }) }).then(() => api('/api/visitor/stats').then(setStats)).catch(() => {})
    }
    sessionStorage.setItem('lastActivityTime', String(Date.now()))
  }, [])
  const pages = Math.max(1, Math.ceil(stores.length / 12))
  const shown = stores.slice((page - 1) * 12, page * 12)
  return <>
    <section className="hero"><div className="hero-copy"><span className="eyebrow">NEIGHBORHOOD FINDS</span><h1>우리 동네 가게를<br /><em>가까이에서</em> 만나보세요.</h1><p>명지 이웃들의 진짜 가게와 혜택을 모았어요.</p><form className="search" onSubmit={e => { e.preventDefault(); fetchStores(category, term) }}><input value={term} onChange={e => setTerm(e.target.value)} placeholder="가게 이름이나 동네 검색" aria-label="가게 검색" /><button className="button primary">검색 <span>↗</span></button></form></div><div className="hero-art"><div className="sun"></div><div className="art-card art-card-back">이웃 가게를 둘러봐요 <span>♡</span></div><div className="art-card art-card-main"><span className="art-icon">🥐</span><div><b>우리 동네의 발견</b><small>가까운 곳에서 만나는 이웃 가게</small></div><span className="art-arrow">↗</span></div><div className="art-sticker">LOCAL<br />LOVE</div></div></section>
    <section className="section"><div className="section-head"><div><span className="eyebrow">FIND YOUR FAVORITE</span><h2>동네 가게 둘러보기</h2><p>분야별로 살펴보고, 마음에 드는 가게를 찾아보세요.</p></div><span className="result-count">{stores.length}개의 점빵</span></div><div className="filters"><button className={category === '전체' ? 'filter active' : 'filter'} onClick={() => { setCategory('전체'); fetchStores('전체', term) }}>모두 보기</button>{categories.map(c => <button key={c} className={category === c ? 'filter active' : 'filter'} onClick={() => { setCategory(c); fetchStores(c, term) }}>{icon[c]} {c}</button>)}</div>
      {loading ? <div className="empty">가게를 불러오는 중이에요…</div> : error ? <div className="empty error"><b>가게 목록을 불러오지 못했어요</b><span>{error}</span><button className="button quiet" onClick={() => fetchStores()}>다시 시도</button></div> : shown.length ? <div className="store-grid">{shown.map(s => <StoreCard key={s._id} store={s} />)}</div> : <div className="empty"><span className="empty-icon">⌕</span><b>아직 가게가 없어요</b><span>다른 검색어나 카테고리도 살펴보세요.</span></div>}
      {pages > 1 && <div className="pagination">{Array.from({ length: pages }, (_, i) => <button key={i} className={page === i + 1 ? 'page active' : 'page'} onClick={() => { setPage(i + 1); scrollTo({ top: 380, behavior: 'smooth' }) }}>{i + 1}</button>)}</div>}
    </section>
    {!!events.length && <section className="section tinted"><div className="section-head"><div><span className="eyebrow">SPECIAL FOR NEIGHBORS</span><h2>지금 진행 중인 혜택</h2><p>기간 한정 이벤트를 놓치지 마세요.</p></div><a href="#/login" className="text-link">가게 등록 안내 ↗</a></div><div className="store-grid">{events.slice(0, 3).map(e => <EventCard key={`${e._id}-${e.event_id}`} event={e} />)}</div></section>}
    {!!recent.length && <section className="section"><div className="section-head"><div><span className="eyebrow">JUST JOINED</span><h2>새로 만난 이웃점빵</h2><p>새롭게 등록된 가게를 소개해요.</p></div></div><div className="store-grid">{recent.slice(0, 3).map(s => <StoreCard key={s._id} store={s} />)}</div></section>}
    <section className="stats-strip"><div><span>동네와 함께한 방문</span><b>{stats?.total_visits ?? '—'}</b><small>누적 방문</small></div><div><span>오늘의 이웃</span><b>{stats?.unique_visits ?? '—'}</b><small>오늘 방문</small></div><div className="stats-note">좋은 가게를 발견했다면<br /><strong>이웃에게도 알려주세요.</strong></div></section>
  </>
}

function StoreCard({ store }) {
  const [showDetails, setShowDetails] = useState(false)
  const sourcePhoto = safeSiteUrl(store.description?.match(/<img[^>]+src=["']([^"']+)["']/i)?.[1])
  const thumb = sourcePhoto.replace('/uploads/', '/uploads/thumb/')
  return <article className="store-card"><button className="store-summary" onClick={() => setShowDetails(true)} aria-haspopup="dialog"><span className={`store-photo c-${categories.indexOf(store.category)}`}>{thumb ? <img className="store-thumb" src={thumb} alt={`${store.name} 사진`} loading="lazy" /> : <span aria-hidden="true">{icon[store.category] || '✦'}</span>}<span className="store-photo-label">{store.category || '이웃 가게'}</span></span><span className="store-title"><b>{store.name}</b><span className="store-owner">{store.nickname}</span>{store.benefit && <span className="store-benefit"><b>이웃 혜택</b> {store.benefit}</span>}{store.address && <span className="store-address">⌖ {store.address}</span>}</span><span className="store-open-label">자세히 +</span></button>{showDetails && <StoreDetail store={store} photo={sourcePhoto} onClose={() => setShowDetails(false)} />}</article>
}

function StoreDetail({ store, photo, onClose }) {
  const modalScroll = useRef(null)
  useEffect(() => {
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose() }
    document.body.style.overflow = 'hidden'
    if (modalScroll.current) modalScroll.current.scrollTop = 0
    window.addEventListener('keydown', closeOnEscape)
    return () => { document.body.style.overflow = previousOverflow; window.removeEventListener('keydown', closeOnEscape) }
  }, [onClose])
  const description = photo ? store.description?.replace(/<img\b[^>]*>/i, '') : store.description
  return createPortal(<div className="detail-backdrop" onClick={onClose}><section className="detail-modal" role="dialog" aria-modal="true" aria-labelledby={`store-detail-${store._id}`} onClick={event => event.stopPropagation()}><button className="detail-close" type="button" onClick={onClose} aria-label="상세 정보 닫기">×</button><div ref={modalScroll} className="detail-modal-scroll">{photo && <div className="detail-cover"><img src={photo} alt={`${store.name} 매장 사진`} /></div>}<div className="detail-body"><div className="detail-heading"><span className="detail-category">ℹ️ {store.category || '이웃 가게'}</span><h2 id={`store-detail-${store._id}`}>{store.name}</h2>{store.nickname && <p>{store.nickname}</p>}</div>{(store.benefit || store.code) && <section className="detail-benefits">{store.benefit && <p><span aria-hidden="true">🎁</span> {store.benefit}</p>}{store.code && <p className="detail-code"><span aria-hidden="true">🔑</span> {store.code}</p>}</section>}{(store.contact || store.site_url || store.address) && <section className="detail-contacts" aria-label="가게 정보">{store.contact && <div className="detail-contact"><span aria-hidden="true">📞</span><a href={`tel:${store.contact}`}>{store.contact}</a></div>}{safeSiteUrl(store.site_url) && <div className="detail-contact"><span aria-hidden="true">🌐</span><a href={safeSiteUrl(store.site_url)} target="_blank" rel="noreferrer">{store.site_url}</a></div>}{store.address && <div className="detail-contact"><span aria-hidden="true">🚘</span><span>{store.address}</span></div>}</section>}{store.address && <KakaoMap address={store.address} />}{description && <section className="detail-description"><span className="eyebrow">ABOUT THE STORE</span><h3>가게 소개</h3><div className="rich-content" dangerouslySetInnerHTML={{ __html: safeHtml(description) }} /></section>}</div></div></section></div>, document.body)
}

const KAKAO_MAP_KEY = import.meta.env.VITE_KAKAO_MAP_KEY || '67015c72ec5b9ba4909f201cc8aa8601'
let kakaoSdkPromise
function loadKakaoMaps() {
  if (window.kakao?.maps?.services) return Promise.resolve(window.kakao)
  if (kakaoSdkPromise) return kakaoSdkPromise
  kakaoSdkPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(KAKAO_MAP_KEY)}&libraries=services&autoload=false`
    script.async = true
    script.onload = () => window.kakao?.maps?.load ? window.kakao.maps.load(() => resolve(window.kakao)) : reject(new Error('카카오 지도를 초기화하지 못했습니다.'))
    script.onerror = () => reject(new Error('카카오 지도를 불러오지 못했습니다.'))
    document.head.appendChild(script)
  })
  return kakaoSdkPromise
}

function KakaoMap({ address }) {
  const mapElement = useRef(null)
  const [message, setMessage] = useState('지도 위치를 찾는 중이에요…')
  useEffect(() => {
    let cancelled = false
    loadKakaoMaps().then(kakao => {
      if (cancelled || !mapElement.current) return
      const map = new kakao.maps.Map(mapElement.current, { center: new kakao.maps.LatLng(35.1, 129.0), level: 4 })
      const geocoder = new kakao.maps.services.Geocoder()
      geocoder.addressSearch(address, (result, status) => {
        if (cancelled) return
        if (status === kakao.maps.services.Status.OK) {
          const point = new kakao.maps.LatLng(result[0].y, result[0].x)
          new kakao.maps.Marker({ map, position: point })
          map.setCenter(point)
          setMessage('')
        } else setMessage('지도에서 주소를 찾지 못했어요. 아래 버튼으로 위치를 확인해 주세요.')
      })
    }).catch(error => { if (!cancelled) setMessage(error.message) })
    return () => { cancelled = true }
  }, [address])
  return <section className="store-map"><div className="map-heading"><b>📍 가게 위치</b><a href={`https://map.kakao.com/link/search/${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">지도 앱에서 열기 ↗</a></div>{message && <p className="map-message">{message}</p>}<div ref={mapElement} className="kakao-map" aria-label={`지도: ${address}`} /></section>
}

function EventCard({ event }) {
  return <article className="event-card"><div className="event-top"><span className="event-badge">NEIGHBOR EVENT</span><span>↗</span></div><h3>{event.name}</h3><small>{event.nickname}</small>{event.event_content && <div className="rich-content event-copy" dangerouslySetInnerHTML={{ __html: safeHtml(event.event_content) }} />}<div className="event-date">{date(event.start_date)} — {date(event.end_date)}</div>{event.benefit && <div className="benefit">{event.benefit}</div>}</article>
}

function PageTitle({ eyebrow, title, text, action }) { return <div className="page-title-row"><div><span className="eyebrow">{eyebrow}</span><h1>{title}</h1>{text && <p>{text}</p>}</div>{action}</div> }
function Login({ go, notify, onLogin }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  async function submit(e) { e.preventDefault(); setBusy(true); setError(''); const data = new FormData(e.currentTarget); try { const result = await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ username: data.get('username'), password: data.get('password') }) }); localStorage.setItem('auth_token', result.token); localStorage.setItem('username', result.username); localStorage.setItem('role', result.role); onLogin(); go('/dashboard') } catch (err) { setError(err.message); notify('로그인할 수 없습니다.') } finally { setBusy(false) } }
  return <div className="auth-layout"><div className="auth-aside"><span className="eyebrow">WELCOME BACK</span><h1>이웃의 가게를<br />함께 키워가요.</h1><p>가게와 이벤트 정보를 편리하게 관리할 수 있어요.</p><span className="auth-emoji">🏡</span></div><form className="form-card auth-card" onSubmit={submit}><span className="eyebrow">MEMBER ACCESS</span><h2>로그인</h2><Field label="아이디"><input name="username" autoComplete="username" required /></Field><Field label="비밀번호"><input name="password" type="password" autoComplete="current-password" required /></Field>{error && <p className="form-error">{error}</p>}<button className="button primary wide" disabled={busy}>{busy ? '확인 중…' : '로그인하기'}</button><p className="form-note">아직 계정이 없으신가요? <a href="#/register">가입 신청</a></p></form></div>
}
function Register() {
  const [error, setError] = useState(''), [success, setSuccess] = useState(''), [busy, setBusy] = useState(false)
  async function submit(e) { e.preventDefault(); setError(''); setSuccess(''); const d = new FormData(e.currentTarget); if (d.get('password') !== d.get('confirm')) { setError('비밀번호가 일치하지 않습니다.'); return } setBusy(true); try { const r = await api('/api/auth/register', { method: 'POST', body: JSON.stringify({ username: d.get('username'), password: d.get('password'), intro: d.get('intro') }) }); setSuccess(r.message || '가입 신청이 완료되었습니다. 관리자 승인 후 이용할 수 있어요.'); e.currentTarget.reset() } catch (err) { setError(err.message) } finally { setBusy(false) } }
  return <div className="form-page"><div className="form-card"><span className="eyebrow">JOIN YOUR NEIGHBORS</span><h1>회원가입</h1><p className="muted">점빵을 운영하거나 이웃으로 함께해 주세요.</p><form onSubmit={submit}><Field label="아이디"><input name="username" minLength="3" maxLength="50" pattern="[\p{L}\p{N}._\-]{3,50}" title="3~50자의 문자, 숫자, 점, 밑줄, 하이픈" autoComplete="username" required /></Field><Field label="비밀번호 (10자 이상)"><input name="password" type="password" minLength="10" maxLength="128" autoComplete="new-password" required /></Field><Field label="비밀번호 확인"><input name="confirm" type="password" required /></Field><Field label="간단한 소개"><textarea name="intro" rows="3" maxLength="500" placeholder="예: OO점빵 사장입니다." /></Field>{error && <p className="form-error">{error}</p>}{success && <p className="form-success">{success}</p>}<button className="button primary wide" disabled={busy}>{busy ? '신청 중…' : '가입 신청'}</button></form><p className="form-note">이미 회원이신가요? <a href="#/login">로그인</a></p></div></div>
}
function Field({ label, children }) { return <label className="field"><span>{label}</span>{children}</label> }
function HtmlEditor({ name, initialValue = '', placeholder }) {
  const editor = useRef(null), picker = useRef(null)
  const [uploading, setUploading] = useState(false), [error, setError] = useState('')
  // Read the editor when the form builds its FormData; the old synced hidden input reached the server empty.
  useEffect(() => {
    const form = editor.current?.closest('form')
    if (!form) return
    const add = (e) => e.formData.set(name, editor.current?.innerHTML || '')
    form.addEventListener('formdata', add)
    return () => form.removeEventListener('formdata', add)
  }, [name])
  const format = (command, value) => { editor.current?.focus(); document.execCommand(command, false, value) }
  async function upload(file) {
    if (!file || !file.type.startsWith('image/')) return
    setUploading(true); setError('')
    try {
      const body = new FormData(); body.append('image', file)
      const result = await api('/api/upload/image', { method: 'POST', body })
      const src = safeSiteUrl(result.url)
      if (!src) throw new Error('서버가 올바른 이미지 주소를 반환하지 않았습니다.')
      editor.current?.focus()
      document.execCommand('insertHTML', false, `<img src="${escapeAttribute(src)}" alt="${escapeAttribute(file.name)}">`)
    } catch (e) { setError(`이미지를 올리지 못했어요: ${e.message}`) } finally { setUploading(false); if (picker.current) picker.current.value = '' }
  }
  return <div className="rich-editor-wrap"><div className="editor-toolbar"><button type="button" onClick={() => format('bold') } aria-label="굵게"><b>B</b></button><button type="button" onClick={() => format('italic')} aria-label="기울임"><i>I</i></button><button type="button" onClick={() => format('insertUnorderedList')} aria-label="목록">• 목록</button><button type="button" onClick={() => format('formatBlock', 'blockquote')} aria-label="인용">인용</button><button type="button" onClick={() => picker.current?.click()} disabled={uploading}>{uploading ? '이미지 업로드 중…' : '이미지 추가'}</button><input ref={picker} className="file-picker" type="file" accept="image/jpeg,image/png,image/gif,image/webp" onChange={e => upload(e.target.files?.[0])} /></div><div ref={editor} className="rich-editor" contentEditable role="textbox" aria-multiline="true" data-placeholder={placeholder} suppressContentEditableWarning dangerouslySetInnerHTML={{ __html: safeHtml(initialValue) }} />{error && <small className="form-error">{error}</small>}</div>
}
function Dashboard({ auth, go }) {
  const [hidden, setHidden] = useState([])
  // Notice only: if the list fails to load, the dashboard still works without it.
  useEffect(() => { if (auth.role !== 'admin') api('/api/my/stores').then(rows => setHidden(rows.filter(s => s.isUsed === 'N'))).catch(() => {}) }, [auth.role])
  const links = auth.role === 'admin' ? [['가게 목록', '모든 점빵을 관리해요', '🏪', '/stores'], ['이벤트 관리', '전체 이벤트를 살펴봐요', '🎉', '/events'], ['회원 승인', '가입과 가게 권한을 관리해요', '👋', '/users'], ['비밀번호 변경', '로그인 비밀번호를 바꿔요', '🔑', '/password']] : [['내 점빵', '내 가게 정보를 관리해요', '🏪', '/my-stores'], ['내 이벤트', '가게 이벤트를 관리해요', '🎉', '/my-events'], ['비밀번호 변경', '로그인 비밀번호를 바꿔요', '🔑', '/password']]
  return <><PageTitle eyebrow="MY NEIGHBORHOOD" title={`${auth.username || '이웃'}님, 반가워요`} text="이웃점빵 운영 메뉴를 선택해 주세요." />{hidden.length > 0 && <button type="button" className="notice-banner" onClick={() => go('/my-stores')}><b>숨김 처리된 가게가 있어요</b><span>{hidden.map(s => s.name).join(', ')}: 관리자가 비공개로 설정해 손님 화면에 보이지 않아요. 관리자에게 문의해 주세요.</span><i>↗</i></button>}<div className="dashboard-grid">{links.map(([t,d,i,path]) => <button className="dashboard-card" key={path} onClick={() => go(path)}><span>{i}</span><b>{t}</b><small>{d}</small><i>↗</i></button>)}</div></>
}
// shortcut: filters the already-loaded list in the browser, fine for a few thousand rows; move to a server query if lists grow past that.
const matches = (q, ...fields) => !q.trim() || fields.some(v => String(v ?? '').replace(/<[^>]*>/g, ' ').toLowerCase().includes(q.trim().toLowerCase()))
// Member, store and event states share one colored badge: [label, tone class].
const badges = { approved: ['승인', 'ok'], pending: ['승인 대기', 'wait'], rejected: ['반려', 'bad'], suspended: ['정지', 'off'], Y: ['공개', 'ok'], W: ['준비중', 'wait'], N: ['숨김', 'off'], 진행중: ['진행중', 'ok'], 예정: ['예정', 'soon'], 종료: ['종료', 'off'] }
const Badge = ({ value }) => { const [label, tone] = badges[value] || [value || '등록됨', '']; return <span className={`status ${tone}`}>{label}</span> }
function SearchBox({ value, onChange, placeholder, count }) {
  return <div className="list-search"><input type="search" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />{value.trim() && <small>{count ? `${count}건` : '검색 결과가 없어요.'}</small>}</div>
}
function PasswordForm({ go, notify }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false)
  async function submit(e) {
    e.preventDefault(); setError(''); const d = new FormData(e.currentTarget)
    if (d.get('next') !== d.get('confirm')) { setError('새 비밀번호가 서로 일치하지 않습니다.'); return }
    setBusy(true)
    try { await api('/api/auth/password', { method: 'POST', body: JSON.stringify({ current: d.get('current'), next: d.get('next') }) }); notify('비밀번호를 변경했어요.'); go('/dashboard') } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return <div className="form-page"><div className="form-card"><span className="eyebrow">ACCOUNT</span><h1>비밀번호 변경</h1><p className="muted">임시 비밀번호를 받으셨다면 꼭 새 비밀번호로 바꿔 주세요.</p><form onSubmit={submit}><Field label="현재 비밀번호"><input name="current" type="password" autoComplete="current-password" required /></Field><Field label="새 비밀번호 (10자 이상)"><input name="next" type="password" minLength="10" maxLength="128" autoComplete="new-password" required /></Field><Field label="새 비밀번호 확인"><input name="confirm" type="password" autoComplete="new-password" required /></Field>{error && <p className="form-error">{error}</p>}<button className="button primary wide" disabled={busy}>{busy ? '변경 중…' : '비밀번호 변경'}</button></form></div></div>
}
function StoreList({ admin = false, go }) {
  const [rows, setRows] = useState([]), [error, setError] = useState(''), [loading, setLoading] = useState(true), [q, setQ] = useState('')
  const shown = rows.filter(s => matches(q, s.name, s.category, s.nickname, s.address))
  const load = useCallback(() => { setLoading(true); api(admin ? '/api/storesAll' : '/api/my/stores').then(setRows).catch(e => setError(e.message)).finally(() => setLoading(false)) }, [admin])
  useEffect(load, [load])
  return <><PageTitle eyebrow={admin ? 'ADMIN / STORES' : 'MY STORES'} title={admin ? '가게 관리' : '내 점빵'} text="가게 정보를 확인하고 수정할 수 있어요." action={admin && <button className="button primary" onClick={() => go('/store/new')}>＋ 점빵 등록</button>} />{error ? <div className="empty error">{error}</div> : loading ? <div className="empty">불러오는 중…</div> : !rows.length ? <div className="empty">{admin ? '등록된 가게가 없어요.' : '아직 연결된 가게가 없어요. 관리자 승인 때 가게가 연결돼요.'}</div> : <>{admin && <SearchBox value={q} onChange={setQ} placeholder="가게명, 분야, 운영자, 주소로 검색" count={shown.length} />}<div className="table-wrap"><table><thead><tr><th>가게명</th><th>분야</th><th>운영자</th>{admin && <th>공개</th>}<th></th></tr></thead><tbody>{shown.map(s => <tr key={s._id}><td><b>{s.name}</b>{!admin && s.isUsed === 'W' && <small> · 준비중: 가게 소개를 채워 저장하면 공개돼요</small>}{!admin && s.isUsed === 'N' && <small> · 숨김: 관리자가 비공개로 설정해 손님 화면에 보이지 않아요. 관리자에게 문의해 주세요</small>}</td><td data-label="분야">{s.category}</td><td data-label="운영자">{s.nickname}</td>{admin && <td data-label="공개"><Badge value={s.isUsed} /></td>}<td className="row-actions"><button className="button quiet small" onClick={() => go(`/store/${s._id}`)}>수정 ↗</button></td></tr>)}</tbody></table></div></>}</>
}
function EventList({ admin = false, go }) {
  const [rows, setRows] = useState([]), [error, setError] = useState(''), [loading, setLoading] = useState(true), [q, setQ] = useState('')
  const shown = rows.filter(e => matches(q, e.store_name, e.event_status, e.event_content))
  const load = useCallback(() => { setLoading(true); api(admin ? '/api/events' : '/api/my/events').then(setRows).catch(e => setError(e.message)).finally(() => setLoading(false)) }, [admin])
  useEffect(load, [load])
  return <><PageTitle eyebrow={admin ? 'ADMIN / EVENTS' : 'MY EVENTS'} title={admin ? '이벤트 관리' : '내 이벤트'} text="이웃과 나눌 행사와 혜택을 관리해요." action={<button className="button primary" onClick={() => go('/event/new')}>＋ 이벤트 등록</button>} />{error ? <div className="empty error">{error}</div> : loading ? <div className="empty">불러오는 중…</div> : !rows.length ? <div className="empty">등록된 이벤트가 없어요.</div> : <>{admin && <SearchBox value={q} onChange={setQ} placeholder="가게명, 상태(진행중·예정·종료), 이벤트 내용으로 검색" count={shown.length} />}<div className="table-wrap"><table><thead><tr><th>가게</th><th>기간</th><th>상태</th><th></th></tr></thead><tbody>{shown.map(e => <tr key={e.event_id}><td><b>{e.store_name || `가게 #${e.store_id}`}</b></td><td data-label="기간">{date(e.start_date)} — {date(e.end_date)}</td><td data-label="상태"><Badge value={e.event_status} />{e.store_isUsed && e.store_isUsed !== 'Y' && <span className="status off">비공개 가게</span>}</td><td className="row-actions"><button className="button quiet small" onClick={() => go(`/event/${e.event_id}`)}>수정 ↗</button></td></tr>)}</tbody></table></div></>}</>
}
function Users({ notify }) {
  const [rows, setRows] = useState([]), [stores, setStores] = useState([]), [links, setLinks] = useState({}), [newFor, setNewFor] = useState(null), [error, setError] = useState(''), [q, setQ] = useState(''), [temp, setTemp] = useState(null)
  const load = useCallback(async () => {
    try {
      // Stores reload too, so a store created at approval shows by name.
      const [users, all] = await Promise.all([api('/api/admin/users/all'), api('/api/storesAll')])
      // shortcut: one request per member, fine for tens of members; add a joined list API if it grows to hundreds.
      const linked = await Promise.all(users.map(u => api(`/api/admin/users/${u.id}/stores`)))
      setRows(users); setStores(all); setLinks(Object.fromEntries(users.map((u, i) => [u.id, linked[i]])))
    } catch (e) { setError(e.message) }
  }, [])
  // Block body: useEffect must not get a Promise back, React would call it as cleanup on unmount and crash.
  useEffect(() => { load() }, [load])
  const storeName = (id) => stores.find(s => s._id === id)?.name || `가게 #${id}`
  const link = (id, storeId, mode) => api(`/api/admin/users/${id}/stores`, { method: 'POST', body: JSON.stringify({ store_id: storeId, mode }) })
  const setStatus = (id, status) => api(`/api/admin/users/${id}/approve`, { method: 'POST', body: JSON.stringify({ status }) })
  async function resetPassword(u) {
    if (!confirm(`${u.username} 계정의 비밀번호를 임시 비밀번호로 바꿀까요? 지금 비밀번호로는 더 이상 로그인할 수 없어요.`)) return
    try {
      const { temporaryPassword } = await api(`/api/admin/users/${u.id}/reset-password`, { method: 'POST' })
      // Kept only in memory on that member's row; gone on 닫기 or reload.
      setTemp({ id: u.id, value: temporaryPassword })
    } catch (e) { notify(e.message) }
  }
  async function copyTemp() {
    try { await navigator.clipboard.writeText(temp.value); notify('임시 비밀번호를 복사했어요.') } catch { notify('복사하지 못했어요. 직접 선택해서 복사해 주세요.') }
  }
  async function run(task, message) { try { await task(); notify(message); load() } catch (e) { notify(e.message) } }
  function approve(u, form) {
    const d = new FormData(form), isNew = d.get('store_id') === 'new', picked = Number(d.get('store_id'))
    if (isNew && !form.reportValidity()) return
    if (!isNew && !picked && (u.status === 'approved' || !links[u.id]?.length)) { notify('연결할 가게를 골라 주세요.'); return }
    // Link before approving: if approval fails the member is still pending and cannot log in.
    run(async () => {
      // New store starts as 'W' (준비중): hidden until the owner saves an intro, then the API publishes it.
      const storeId = isNew ? (await api('/api/stores', { method: 'POST', body: JSON.stringify({ category: d.get('category'), name: d.get('name').trim(), nickname: d.get('nickname').trim(), isUsed: 'W' }) }))._id : picked
      if (storeId) await link(u.id, storeId, 'add')
      await setStatus(u.id, 'approved')
      setNewFor(null)
    }, isNew ? '새 가게를 만들어 연결하고 승인했어요.' : !picked ? '승인했어요.' : u.status === 'approved' ? '가게를 연결했어요.' : '가게를 연결하고 승인했어요.')
  }
  const shown = rows.filter(u => matches(q, u.username, u.intro, u.status, badges[u.status]?.[0],...(links[u.id] || []).map(storeName)))
  return <><PageTitle eyebrow="ADMIN / MEMBERS" title="회원 관리" text="가게를 연결해서 승인하면 사장님이 가게와 이벤트를 관리할 수 있어요." />{error ? <div className="empty error">{error}</div> : <><SearchBox value={q} onChange={setQ} placeholder="아이디, 소개, 상태, 연결된 가게로 검색" count={shown.length} /><div className="table-wrap"><table><thead><tr><th>아이디</th><th>소개</th><th>상태</th><th>가입일</th><th>연결된 가게</th><th>처리</th></tr></thead><tbody>{shown.map(u => <tr key={u.id}><td><b>{u.username}</b></td><td data-label="소개">{u.intro}</td><td data-label="상태"><Badge value={u.status} /></td><td data-label="가입일" className="nowrap">{date(u.created_at)}</td><td data-label="연결된 가게"><div className="chips">{(links[u.id] || []).map(sid => <span className="chip" key={sid}>{storeName(sid)}<button type="button" aria-label={`${storeName(sid)} 연결 해제`} onClick={() => run(() => link(u.id, sid, 'remove'), '가게 연결을 해제했어요.')}>×</button></span>)}</div></td><td className="row-actions"><form className="member-actions" onSubmit={e => e.preventDefault()}><select name="store_id" defaultValue="" aria-label="연결할 가게" onChange={e => setNewFor(e.target.value === 'new' ? u.id : null)}><option value="">가게 선택</option><option value="new">＋ 새 가게</option>{stores.filter(s => !links[u.id]?.includes(s._id)).map(s => <option key={s._id} value={s._id}>{s.name}</option>)}</select>{newFor === u.id && <div className="member-new"><select name="category" aria-label="분야">{categories.map(c => <option key={c}>{c}</option>)}</select><input name="name" placeholder="가게명" aria-label="가게명" maxLength="50" required /><input name="nickname" placeholder="운영자 / 별칭" aria-label="운영자 / 별칭" maxLength="50" required /></div>}<button type="button" className="button quiet small" onClick={e => approve(u, e.currentTarget.form)}>{u.status === 'approved' ? '가게 연결' : '승인'}</button><button type="button" className="button quiet small" onClick={() => run(() => setStatus(u.id, 'rejected'), '회원 상태를 변경했어요.')}>반려</button><button type="button" className="button quiet small" onClick={() => run(() => setStatus(u.id, 'suspended'), '회원 상태를 변경했어요.')}>정지</button><button type="button" className="button quiet small" onClick={() => resetPassword(u)}>비번 초기화</button><button type="button" className="button quiet small danger" onClick={() => confirm(`${u.username} 계정을 완전히 삭제할까요? 가게 연결도 함께 지워지고 되돌릴 수 없어요. 가게와 이벤트는 남아요.`) && run(() => api(`/api/admin/users/${u.id}`, { method: 'DELETE' }), '회원을 삭제했어요.')}>삭제</button></form>{temp?.id === u.id && <div className="temp-pass"><span>임시 비밀번호</span><input readOnly value={temp.value} aria-label={`${u.username} 임시 비밀번호`} onFocus={e => e.target.select()} /><button type="button" className="button quiet small" onClick={copyTemp}>복사</button><button type="button" className="button quiet small" onClick={() => setTemp(null)}>닫기</button><small>사장님께 전달하고, 로그인 후 비밀번호 변경을 안내해 주세요.</small></div>}</td></tr>)}</tbody></table></div></>}</>
}
function StoreForm({ route, auth, go, notify }) {
  const id = route === '/store/new' ? null : route.split('/')[2]
  const [initial, setInitial] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { if (!id) return; api(`/api/stores/${id}`).then(setInitial).catch(e => setError(e.message)) }, [id])
  async function submit(e) { e.preventDefault(); setBusy(true); setError(''); const d = new FormData(e.currentTarget); const payload = Object.fromEntries(['category','name','nickname','description','benefit','code','contact','address','site_url','isUsed'].map(k => [k, d.get(k) || ''])); if (auth.role !== 'admin') delete payload.isUsed; try { await api(id ? `/api/stores/${id}` : '/api/stores', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) }); notify('점빵 정보를 저장했어요.'); go(auth.role === 'admin' ? '/stores' : '/my-stores') } catch (e) { setError(e.message) } finally { setBusy(false) } }
  async function remove() {
    if (initial.isUsed === 'Y') { setError('공개 중인 점빵은 삭제할 수 없어요. 공개 상태를 숨김으로 바꿔 저장한 뒤 삭제해 주세요.'); return }
    // Typing the name guards an irreversible delete that also removes the store's events and owner links.
    if (prompt(`삭제하면 이 점빵의 이벤트와 사장님 연결까지 모두 지워지고 되돌릴 수 없어요.
삭제하려면 점빵 이름 "${initial.name}"을(를) 입력하세요.`) !== initial.name) return
    setBusy(true); setError('')
    try { await api(`/api/stores/${id}`, { method: 'DELETE' }); notify('점빵을 삭제했어요.'); go('/stores') } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return <div className="form-page"><div className="form-card wide-form"><span className="eyebrow">STORE PROFILE</span><h1>{id ? '점빵 정보 수정' : '새 점빵 등록'}</h1>{error && <p className="form-error">{error}</p>}{id && !initial ? !error && <div className="empty">가게 정보를 불러오는 중…</div> : <form onSubmit={submit}><div className="form-grid"><Field label="분야"><select name="category" defaultValue={initial?.category || categories[0]}>{categories.map(c => <option key={c}>{c}</option>)}</select></Field><Field label="가게명"><input name="name" defaultValue={initial?.name} required /></Field><Field label="운영자 / 별칭"><input name="nickname" defaultValue={initial?.nickname} required /></Field><Field label="연락처"><input name="contact" defaultValue={initial?.contact} /></Field><Field label="웹사이트"><input name="site_url" type="url" defaultValue={initial?.site_url} placeholder="https://" /></Field><Field label="주소"><input name="address" defaultValue={initial?.address} /></Field><Field label="이웃 혜택"><textarea name="benefit" rows="2" defaultValue={initial?.benefit} /></Field><Field label="혜택 코드"><input name="code" defaultValue={initial?.code} /></Field><Field label="가게 소개"><HtmlEditor name="description" initialValue={initial?.description} placeholder="가게를 소개해 주세요." /></Field>{auth.role === 'admin' && <Field label="공개 상태"><select name="isUsed" defaultValue={initial?.isUsed || 'Y'}><option value="Y">공개</option><option value="N">숨김</option><option value="W">준비중</option></select></Field>}</div><p className="form-note">공개 화면에는 허용된 HTML 태그만 표시됩니다.</p><div className="form-actions">{id && auth.role === 'admin' && <button type="button" className="button quiet danger" disabled={busy} onClick={remove}>삭제</button>}<button type="button" className="button quiet" onClick={() => go(auth.role === 'admin' ? '/stores' : '/my-stores')}>취소</button><button className="button primary" disabled={busy}>{busy ? '저장 중…' : '저장하기'}</button></div></form>}</div></div>
}
const dayInput = (v) => v ? String(v).slice(0, 10) : '' // wall-clock date, see date()
function EventForm({ route, auth, go, notify }) {
  const id = route === '/event/new' ? null : route.split('/')[2]
  const [event, setEvent] = useState(null), [stores, setStores] = useState(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  useEffect(() => { const listPath = auth.role === 'admin' ? '/api/storesAll' : '/api/my/stores'; api(listPath).then(setStores).catch(e => setError(e.message)); if (id) api(`/api/events/${id}`).then(setEvent).catch(e => setError(e.message)) }, [id, auth.role])
  async function submit(e) { e.preventDefault(); setBusy(true); setError(''); const d = new FormData(e.currentTarget); const payload = Object.fromEntries(['store_id','event_content','start_date','end_date'].map(k => [k, d.get(k)])); payload.store_id = Number(payload.store_id); payload.start_date += 'T00:00:00'; payload.end_date += 'T23:59:59'; /* end covers the whole last day, so a one-day event is valid */ try { await api(id ? `/api/events/${id}` : '/api/events', { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) }); notify('이벤트를 저장했어요.'); go(auth.role === 'admin' ? '/events' : '/my-events') } catch (e) { setError(e.message) } finally { setBusy(false) } }
  async function remove() { if (!confirm('이 이벤트를 삭제할까요? 삭제하면 되돌릴 수 없어요.')) return; setBusy(true); setError(''); try { await api(`/api/events/${id}`, { method: 'DELETE' }); notify('이벤트를 삭제했어요.'); go(auth.role === 'admin' ? '/events' : '/my-events') } catch (e) { setError(e.message) } finally { setBusy(false) } }
  return <div className="form-page"><div className="form-card wide-form"><span className="eyebrow">NEIGHBOR EVENT</span><h1>{id ? '이벤트 수정' : '이벤트 등록'}</h1>{error && <p className="form-error">{error}</p>}{(id && !event) || !stores ? !error && <div className="empty">이벤트를 불러오는 중…</div> : stores.length === 0 ? <div className="empty"><b>연결된 가게가 없어요</b>관리자가 가게를 연결해 주면 이벤트를 등록할 수 있어요.</div> : <form onSubmit={submit}><div className="form-grid"><Field label="가게"><select name="store_id" defaultValue={event?.store_id || ''} required><option value="">가게를 선택하세요</option>{stores.map(s => <option key={s._id} value={s._id}>{s.name}</option>)}</select></Field><Field label="시작일"><input type="date" name="start_date" defaultValue={dayInput(event?.start_date)} required /></Field><Field label="종료일"><input type="date" name="end_date" defaultValue={dayInput(event?.end_date)} required /></Field><Field label="이벤트 내용"><HtmlEditor name="event_content" initialValue={event?.event_content} placeholder="이벤트 내용을 입력하세요." /></Field></div><div className="form-actions">{id && <button type="button" className="button quiet danger" disabled={busy} onClick={remove}>삭제</button>}<button type="button" className="button quiet" onClick={() => go(auth.role === 'admin' ? '/events' : '/my-events')}>취소</button><button className="button primary" disabled={busy}>{busy ? '저장 중…' : '저장하기'}</button></div></form>}</div></div>
}

export default App
