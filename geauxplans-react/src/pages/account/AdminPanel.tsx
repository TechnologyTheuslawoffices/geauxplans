import React from 'react';
import { Link } from 'react-router-dom';

/** Staff tools (shown only to TEMPLATE_ADMIN_EMAILS accounts; the server also guards each tool). */
const TOOLS = [
  {
    to: '/admin/interview-designer',
    icon: 'fa-pen-ruler',
    title: 'Interview Designer',
    text: 'Change the questions clients answer: wording, order, choices, which plans show which pages. Add questions from the catalog.',
  },
  {
    to: '/admin/templates',
    icon: 'fa-file-word',
    title: 'Word templates',
    text: 'Upload, check and make live the Word files documents are drafted from. Open a template for the AI drafter and law check.',
  },
  {
    to: '/admin/law-library',
    icon: 'fa-scale-balanced',
    title: 'Law library',
    text: 'The Louisiana law the AI reads, taken daily from legis.la.gov. Search it, see what changed, crawl now.',
  },
  {
    to: '/admin/email-drips',
    icon: 'fa-envelope-open-text',
    title: 'Nurture emails',
    text: 'The email sequences for Starter Kit leads, plan starters and Legal Edge members. See what went out, preview and test each email, look up a person.',
  },
];

const AdminPanel: React.FC = () => (
  <div>
    <h2 className="mb-3">Admin</h2>
    <div className="row g-3">
      {TOOLS.map((t) => (
        <div key={t.to} className="col-md-6">
          <Link to={t.to} className="card h-100 text-decoration-none text-reset">
            <div className="card-body">
              <h5 className="card-title">
                <i className={`fas ${t.icon} me-2`}></i>
                {t.title}
              </h5>
              <p className="card-text text-muted mb-0">{t.text}</p>
            </div>
          </Link>
        </div>
      ))}
    </div>
  </div>
);

export default AdminPanel;
