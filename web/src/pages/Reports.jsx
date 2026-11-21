import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api/client.js';
import PageHeader from '../components/PageHeader.jsx';

export default function Reports() {
  const [reports, setReports] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api('/reports').then((d) => setReports(d.reports)).catch((e) => setError(e.message));
  }, []);

  return (
    <>
      <PageHeader title="Reports" sub="Run a report, print it or export it to Excel" />
      {error && <p className="error">{error}</p>}
      <div className="tile-grid">
        {reports?.map((r) => (
          <Link key={r.name} to={`/reports/${r.name}`} className="tile report-tile">
            <h2 className="tile-name">{r.title}</h2>
          </Link>
        ))}
      </div>
      {reports && reports.length === 0 && <p className="empty">No reports available.</p>}
    </>
  );
}
