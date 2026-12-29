'use client';

import React from 'react';
import type { LevelFilter } from '../types';

interface AttendanceFilterBarProps {
  levelFilter: LevelFilter;
  onLevelChange: (level: LevelFilter) => void;
}

const LEVELS: { value: LevelFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'primary', label: 'Primary' },
  { value: 'middle', label: 'Middle' },
  { value: 'secondary', label: 'Secondary' },
];

export default function AttendanceFilterBar({
  levelFilter,
  onLevelChange,
}: AttendanceFilterBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-3 mb-4">
      {/* Level filter pills */}
      <div className="flex gap-1.5">
        {LEVELS.map(({ value, label }) => (
          <button
            key={value}
            onClick={() => onLevelChange(value)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
              levelFilter === value
                ? 'bg-[#4729F4] text-white'
                : 'bg-white border border-[#E6E6EC] text-[#6B6B80] hover:bg-[#F5F5FA]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
