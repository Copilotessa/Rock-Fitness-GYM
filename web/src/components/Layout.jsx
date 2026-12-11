import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', end: true },
  { to: '/registration-requests', label: 'Requests' },
  { to: '/members', label: 'Members' },
  { to: '/packages', label: 'Packages' },
  { to: '/trainers', label: 'Trainers' },
  { to: '/fees', label: 'Fees' },
  { to: '/accounts', label: 'Accounts', ownerOnly: true },
  { to: '/expenses', label: 'Expenses' },
  { to: '/reports', label: 'Reports' },
  { to: '/settings', label: 'Settings', ownerOnly: true },
];

export default function Layout() {
  const { user, logout } = useAuth();
  const items = NAV.filter((i) => !i.ownerOnly || user.role === 'owner');

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark" aria-hidden="true">R</span>Rock Fitness</div>
        <nav>
          {items.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.end}
              className={({ isActive }) => 'nav-link' + (isActive ? ' active' : '')}
            >
              {i.label}
            </NavLink>
          ))}
        </nav>
      </aside>
      <div className="main">
        <header className="topbar">
          <span><strong>{user.displayName}</strong>, {user.role}</span>
          <button className="btn btn-ghost" onClick={logout}>Log out</button>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
