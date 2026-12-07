export function CrownIcon({
  className = 'w-8 h-8',
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 64 44"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="modCrownGold" x1="32" y1="2" x2="32" y2="42" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF2C2" />
          <stop offset="30%" stopColor="#FFC451" />
          <stop offset="68%" stopColor="#D6A53B" />
          <stop offset="100%" stopColor="#8E6614" />
        </linearGradient>
      </defs>
      <circle cx="32" cy="5.5" r="3" fill="url(#modCrownGold)" />
      <circle cx="10" cy="14" r="2.4" fill="url(#modCrownGold)" />
      <circle cx="54" cy="14" r="2.4" fill="url(#modCrownGold)" />
      <circle cx="20.5" cy="11" r="2" fill="url(#modCrownGold)" />
      <circle cx="43.5" cy="11" r="2" fill="url(#modCrownGold)" />
      <path
        d="M8 34L4.5 16.5L17.5 23.5L21 14L27.5 22L32 9.5L36.5 22L43 14L46.5 23.5L59.5 16.5L56 34H8Z"
        fill="url(#modCrownGold)"
        stroke="#FFE7A0"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <rect
        x="8"
        y="36.5"
        width="48"
        height="4.5"
        rx="2"
        fill="url(#modCrownGold)"
      />
    </svg>
  );
}
