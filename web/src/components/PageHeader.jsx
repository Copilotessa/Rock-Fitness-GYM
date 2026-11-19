export default function PageHeader({ title, sub, children }) {
  return (
    <div className="page-head page-head-row">
      <div>
        <h1 className="page-title">{title}</h1>
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {children && <div className="page-actions">{children}</div>}
    </div>
  );
}
