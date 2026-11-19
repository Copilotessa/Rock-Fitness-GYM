import BackLink from './BackLink.jsx';

export default function PageHeader({ title, sub, back, children }) {
  return (
    <div className="page-head">
      {back && <BackLink to={back.to}>{back.label}</BackLink>}
      <div className="page-head-row">
        <div>
          <h1 className="page-title">{title}</h1>
          {sub && <p className="page-sub">{sub}</p>}
        </div>
        {children && <div className="page-actions">{children}</div>}
      </div>
    </div>
  );
}
