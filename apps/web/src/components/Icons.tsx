import React from 'react';

export function SentinelLogo({ className = 'w-6 h-6' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="2" y="2" width="24" height="24" rx="6" fill="#0F1318" stroke="#303A48" strokeWidth="1.5" />
      <path
        d="M14 6.5L20 9.4V14.1C20 17.6 17.4 20.5 14 21.5C10.6 20.5 8 17.6 8 14.1V9.4L14 6.5Z"
        stroke="#10B981"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M11.3 14.1L13.1 15.9L16.9 12.1"
        stroke="#E6EDF3"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
