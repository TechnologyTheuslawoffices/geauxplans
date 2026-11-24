import React from 'react';
import { Navigate, useParams } from 'react-router-dom';
import POAForm from './POAForm';
import { FILL_NOW_PLANS } from '../data/fillNow';
import '../styles/llc-filing-tool.css';
import '../styles/doc-preview.css';

/**
 * /fill-now/:plan — a paid plan's interview opened before payment, with a live
 * locked preview of its documents (see data/fillNow.ts).
 */
const FillNow: React.FC = () => {
  const { plan } = useParams();
  const fillNow = FILL_NOW_PLANS.find(p => p.slug === plan);
  if (!fillNow) return <Navigate to="/fill-now/will" replace />;
  // Keyed so switching tools starts that tool's own interview.
  return <POAForm key={fillNow.slug} fillNow={fillNow} />;
};

export default FillNow;
