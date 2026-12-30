'use client';

import React from 'react';

interface AttendancePageHeaderProps {
  onImport: () => void;
  onExport: () => void;
  onDownloadSample: () => void;
}

export default function AttendancePageHeader({ onImport, onExport, onDownloadSample }: AttendancePageHeaderProps) {
  return (
    <div className="erp-head">
      <div>
        <h1 className="erp-title">Student <em>Attendance</em></h1>
        <p className="erp-sub">Track and manage daily student attendance</p>
      </div>
      <div className="erp-actions">
        <button
          onClick={onDownloadSample}
          className="erp-btn"
        >
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
            <path d="M7.5 1v7m0 0L4.5 5m3 3L10.5 5M2 12h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Download Sample
        </button>
        <button
          onClick={onImport}
          className="erp-btn"
        >
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
            <path d="M7.5 1v9m0 0L4.5 7m3 3L10.5 7M2 12h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Import
        </button>
        <button
          onClick={onExport}
          className="erp-btn"
        >
          <svg width="15" height="15" viewBox="0 0 15 15" fill="none" aria-hidden="true">
            <path d="M7.5 10V1m0 0L4.5 4m3-3L10.5 4M2 12h11" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Export
        </button>
      </div>
    </div>
  );
}
