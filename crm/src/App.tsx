import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { MobileShell } from './mobile/Mobile'
import { AuthProvider, LoginPage, useAuth } from './auth'
import { Avatar, ToastProvider } from './components/ui'
import { RefProvider } from './refdata'
import { useEffect } from 'react'
import { useLocalStorage, useQuery } from './hooks'
import { api } from './api'
import { Dashboard } from './pages/Dashboard'
import { DealsPage } from './pages/Deals'
import { DealDetail } from './pages/DealDetail'
import { ContactsPage } from './pages/Contacts'
import { ContactDetail } from './pages/ContactDetail'
import { CompaniesPage } from './pages/Companies'
import { PartnersPage } from './pages/Partners'
import { OutcomesPage } from './pages/Outcomes'
import { CompanyDetail } from './pages/CompanyDetail'
import { ActivitiesPage } from './pages/Activities'
import { ReportsPage } from './pages/Reports'
import { ReportBuilderPage } from './pages/ReportBuilder'
import { SettingsPage } from './pages/Settings'

const NAV = [
  { to: '/', label: 'Dashboard', ico: '◎', end: true },
  { to: '/deals', label: 'Deals', ico: '▦' },
  { to: '/outcomes', label: 'Outcomes', ico: '★' },
  { to: '/contacts', label: 'Contacts', ico: '◉' },
  { to: '/companies', label: 'Companies', ico: '▣' },
  { to: '/vars', label: 'VARs', ico: '◈' },
  { to: '/erps', label: 'ERPs', ico: '◇' },
  { to: '/isvs', label: 'ISVs', ico: '◆' },
  { to: '/activities', label: 'Tasks & activity', ico: '✓' },
  { to: '/reports', label: 'Reports', ico: '▥' },
  { to: '/settings', label: 'Settings', ico: '⚙' },
]

type Theme = 'system' | 'light' | 'dark'

function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useLocalStorage<Theme>('crm.theme', 'system')
  useEffect(() => {
    const root = document.documentElement
    if (theme === 'system') root.removeAttribute('data-theme')
    else root.setAttribute('data-theme', theme)
  }, [theme])
  return [theme, setTheme]
}

function ThemeToggle() {
  const [theme, setTheme] = useTheme()
  return (
    <div className="theme-toggle" role="radiogroup" aria-label="Theme">
      {(['light', 'system', 'dark'] as Theme[]).map((t) => (
        <button key={t} className={theme === t ? 'active' : ''} onClick={() => setTheme(t)} aria-checked={theme === t} role="radio" title={`${t} theme`}>
          {t === 'light' ? '☀ Light' : t === 'dark' ? '☾ Dark' : 'Auto'}
        </button>
      ))}
    </div>
  )
}

function EnvBanner() {
  const h = useQuery(() => api.get<{ env: string; version: string }>('/api/health'), [])
  if (!h.data || h.data.env === 'production') return null
  return <div className="env-banner">{h.data.env.toUpperCase()} · build {h.data.version} · not real data</div>
}

function Shell() {
  const { user, loading, logout } = useAuth()
  const location = useLocation()
  useTheme()
  if (loading) return <div className="login"><div className="muted">Loading…</div></div>
  if (!user) return <LoginPage />
  const mobile = location.pathname === '/m' || location.pathname.startsWith('/m/')
  // A phone landing on the desktop root goes to the mobile view unless it asked for the desktop.
  if (!mobile && location.pathname === '/' && window.innerWidth < 700 && !location.search.includes('desktop')) return <Navigate to="/m" replace />
  if (mobile) {
    return (
      <RefProvider>
        <Routes><Route path="/m/*" element={<MobileShell />} /></Routes>
      </RefProvider>
    )
  }
  return (
    <RefProvider>
      <div className="shell">
        <aside className="sidebar">
          <div className="brand"><img className="logo" src="/brand/logo.png" alt="" /><span>Ecolens CRM</span></div>
          <nav>
            {NAV.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
                <span className="ico">{n.ico}</span>
                <span className="lbl">{n.label}</span>
              </NavLink>
            ))}
          </nav>
          <div className="spacer" />
          <NavLink to="/m" className="mobile-link">📱 Mobile view</NavLink>
          <ThemeToggle />
          <div className="me">
            <Avatar name={user.name} src={user.picture_url} />
            <div className="txt grow">
              <div className="name truncate">{user.name}</div>
              <div className="email truncate">{user.email}{user.role === 'admin' ? ' · admin' : ''}</div>
            </div>
            <button className="btn ghost sm" style={{ color: '#c3d1c8' }} onClick={logout} title="Sign out">⎋</button>
          </div>
        </aside>
        <div className="main">
          <EnvBanner />
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/deals" element={<DealsPage />} />
            <Route path="/deals/:id" element={<DealDetail />} />
            <Route path="/outcomes" element={<OutcomesPage />} />
            <Route path="/contacts" element={<ContactsPage />} />
            <Route path="/contacts/:id" element={<ContactDetail />} />
            <Route path="/companies" element={<CompaniesPage />} />
            <Route path="/companies/:id" element={<CompanyDetail />} />
            <Route path="/vars" element={<PartnersPage kind="var" />} />
            <Route path="/vars/:id" element={<CompanyDetail />} />
            <Route path="/erps" element={<PartnersPage kind="erp" />} />
            <Route path="/erps/:id" element={<CompanyDetail />} />
            <Route path="/isvs" element={<PartnersPage kind="isv" />} />
            <Route path="/isvs/:id" element={<CompanyDetail />} />
            <Route path="/activities" element={<ActivitiesPage />} />
            <Route path="/reports" element={<ReportsPage />} />
            <Route path="/reports/build" element={<ReportBuilderPage />} />
            <Route path="/settings" element={<SettingsPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </div>
      </div>
    </RefProvider>
  )
}

export function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <Shell />
      </AuthProvider>
    </ToastProvider>
  )
}
