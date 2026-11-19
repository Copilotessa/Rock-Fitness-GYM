import { Link } from 'react-router-dom';

// Quiet "back to the list" link shown above a sub-page title.
export default function BackLink({ to, children }) {
  return (
    <Link className="back-link" to={to}>
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
        <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </Link>
  );
}
