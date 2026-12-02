import React from 'react';

interface IconProps {
  size?: number;
  className?: string;
}

export const HyperDroidLogoIcon: React.FC<IconProps> = ({ size = 24, className }) => (
  <svg width={size} height={size} viewBox="0 0 28 28" fill="none" className={className} aria-hidden="true">
    <rect x="2" y="2" width="24" height="24" rx="7" fill="#161c23" stroke="rgba(78,222,163,0.45)" strokeWidth="1.5" />
    <path d="M8 8.5V19.5M8 14H15.5M15.5 8.5V19.5" stroke="#4edea3" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M19.5 10.5L22 14L19.5 17.5" stroke="#4cd7f6" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export const TimelineIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M3 5.5H17M3 10H12M3 14.5H15" />
    <circle cx="14.5" cy="10" r="1.5" fill="currentColor" />
    <path d="M9.5 3V17" strokeOpacity="0.65" />
  </svg>
);

export const LayersIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3L17.5 7L10 11L2.5 7L10 3Z" />
    <path d="M2.5 10.5L10 14.5L17.5 10.5" />
    <path d="M2.5 14L10 18L17.5 14" />
  </svg>
);

export const CodeIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M7 6L3 10L7 14" />
    <path d="M13 6L17 10L13 14" />
    <path d="M11 4.5L9 15.5" />
  </svg>
);

export const AudioIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <path d="M4 8.5V11.5M7.5 5.5V14.5M11 3.5V16.5M14.5 6.5V13.5M18 9V11" />
  </svg>
);

export const PresetsIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2.5" y="4.5" width="11" height="11" rx="2" />
    <path d="M13.5 8.5L17.5 6V14L13.5 11.5" />
    <path d="M8 7.5V12.5M5.5 10H10.5" />
  </svg>
);

export const ExportIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3V12.5" />
    <path d="M6.5 6.5L10 3L13.5 6.5" />
    <path d="M4 13.5V15.5C4 16.3 4.7 17 5.5 17H14.5C15.3 17 16 16.3 16 15.5V13.5" />
  </svg>
);

export const HubIcon: React.FC<IconProps> = ({ size = 17 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="3" width="6" height="6" rx="1.5" />
    <rect x="11" y="3" width="6" height="6" rx="1.5" />
    <rect x="3" y="11" width="6" height="6" rx="1.5" />
    <rect x="11" y="11" width="6" height="6" rx="1.5" />
  </svg>
);

export const ClipboardIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="4.5" y="4" width="11" height="13" rx="2" />
    <path d="M7.5 4V3C7.5 2.4 8 2 8.5 2H11.5C12 2 12.5 2.4 12.5 3V4" />
    <path d="M7.5 9.5H12.5M7.5 12.5H11" />
  </svg>
);

export const ZipIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 5.5C3 4.7 3.7 4 4.5 4H8.5L10 6H15.5C16.3 6 17 6.7 17 7.5V14.5C17 15.3 16.3 16 15.5 16H4.5C3.7 16 3 15.3 3 14.5V5.5Z" />
    <path d="M10 9V13M8.5 11H11.5" />
  </svg>
);

export const WifiIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 8.5C7 4.8 13 4.8 17 8.5" />
    <path d="M5.8 11.5C8.1 9.2 11.9 9.2 14.2 11.5" />
    <circle cx="10" cy="14.8" r="1.2" fill="currentColor" />
  </svg>
);

export const SparklesIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 2.5L11.7 7.3L16.5 9L11.7 10.7L10 15.5L8.3 10.7L3.5 9L8.3 7.3L10 2.5Z" />
    <path d="M15.5 13.5L16.2 15.3L18 16L16.2 16.7L15.5 18.5L14.8 16.7L13 16L14.8 15.3L15.5 13.5Z" />
  </svg>
);

export const PlayIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M4 2.5L13 8L4 13.5V2.5Z" />
  </svg>
);

export const PauseIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <rect x="3.5" y="2.5" width="3" height="11" rx="0.8" />
    <rect x="9.5" y="2.5" width="3" height="11" rx="0.8" />
  </svg>
);

export const StepBackIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <rect x="3" y="3" width="2" height="10" rx="0.5" />
    <path d="M13 3L6.5 8L13 13V3Z" />
  </svg>
);

export const StepForwardIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <rect x="11" y="3" width="2" height="10" rx="0.5" />
    <path d="M3 3L9.5 8L3 13V3Z" />
  </svg>
);

export const UndoIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5.5 4.5L2.5 7.5L5.5 10.5" />
    <path d="M3 7.5H10C12 7.5 13.5 9 13.5 11C13.5 12.2 12.8 13 11.8 13.5" />
  </svg>
);

export const RedoIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10.5 4.5L13.5 7.5L10.5 10.5" />
    <path d="M13 7.5H6C4 7.5 2.5 9 2.5 11C2.5 12.2 3.2 13 4.2 13.5" />
  </svg>
);

export const ScissorsIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <circle cx="4.5" cy="4.5" r="2" />
    <circle cx="4.5" cy="11.5" r="2" />
    <path d="M6.2 5.7L13.5 11.5M6.2 10.3L13.5 4.5" />
  </svg>
);

export const FlagIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 2.5V14" />
    <path d="M3.5 3H12L10.5 6L12 9H3.5" />
  </svg>
);

export const MagnetIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4.5 3V8.5C4.5 10.7 6.1 12.5 8 12.5C9.9 12.5 11.5 10.7 11.5 8.5V3" />
    <path d="M4.5 5.5H2.5M11.5 5.5H13.5" />
  </svg>
);

export const SafeAreaIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" rx="1.5" />
    <rect x="4.5" y="4.5" width="7" height="7" strokeDasharray="1.5 1.2" />
  </svg>
);

export const GridIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <rect x="2" y="2" width="12" height="12" rx="1.5" />
    <path d="M6 2V14M10 2V14M2 6H14M2 10H14" />
  </svg>
);

export const FullscreenIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 5.5V2.5H5.5M10.5 2.5H13.5V5.5M13.5 10.5V13.5H10.5M5.5 13.5H2.5V10.5" />
  </svg>
);

export const VolumeIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 7H6.5L10.5 3.8V14.2L6.5 11H3.5V7Z" />
    <path d="M13 6.5C14.2 7.8 14.2 10.2 13 11.5" />
    <path d="M14.8 4.8C16.8 7 16.8 11 14.8 13.2" />
  </svg>
);

export const MuteIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 7H6.5L10.5 3.8V14.2L6.5 11H3.5V7Z" />
    <path d="M13 7L16.5 11M16.5 7L13 11" />
  </svg>
);

export const PlusIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
    <path d="M8 3V13M3 8H13" />
  </svg>
);

export const CloseIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
    <path d="M4 4L12 12M12 4L4 12" />
  </svg>
);

export const ChevronLeftIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M10 3.5L5.5 8L10 12.5" />
  </svg>
);

export const ChevronRightIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 3.5L10.5 8L6 12.5" />
  </svg>
);

export const CheckCircleIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="8" cy="8" r="6" />
    <path d="M5.5 8.2L7.2 9.9L10.8 6.3" />
  </svg>
);

export const AlertIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 2.2L14.2 13H1.8L8 2.2Z" />
    <path d="M8 6.5V9.5M8 11.4V11.6" />
  </svg>
);

export const RocketIcon: React.FC<IconProps> = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11.5 3.5C14.2 3.5 16.5 5.8 16.5 8.5C16.5 11.8 13.5 14.5 9.5 15.5L4.5 10.5C5.5 6.5 8.2 3.5 11.5 3.5Z" />
    <circle cx="11.8" cy="8.2" r="1.4" />
    <path d="M4.5 15.5L7 13M4.5 15.5L3 17" />
  </svg>
);

export const RefreshIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M13.5 8A5.5 5.5 0 1 1 11.8 4" />
    <path d="M13.5 2.5V5.5H10.5" />
  </svg>
);

export const ShareIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="12" cy="3.5" r="1.8" />
    <circle cx="4" cy="8" r="1.8" />
    <circle cx="12" cy="12.5" r="1.8" />
    <path d="M5.6 7.1L10.4 4.4M5.6 8.9L10.4 11.6" />
  </svg>
);

export const CopyIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
    <path d="M3.5 10.5H3C2.4 10.5 2 10 2 9.5V3C2 2.4 2.4 2 3 2H9.5C10 2 10.5 2.4 10.5 3V3.5" />
  </svg>
);

export const TrashIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4.5H13M6 4.5V3H10V4.5M5 4.5V13H11V4.5" />
  </svg>
);

export const CpuIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
    <rect x="4" y="4" width="8" height="8" rx="1.2" />
    <rect x="6.5" y="6.5" width="3" height="3" />
    <path d="M6 2V4M10 2V4M6 12V14M10 12V14M2 6H4M2 10H4M12 6H14M12 10H14" />
  </svg>
);

export const ThermometerIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
    <path d="M6.5 9.2V3.5A1.5 1.5 0 0 1 9.5 3.5V9.2A3 3 0 1 1 6.5 9.2Z" />
    <circle cx="8" cy="11.5" r="1.2" fill="currentColor" />
  </svg>
);

export const SlidersIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
    <path d="M3 4H13M3 8H13M3 12H13" />
    <circle cx="6" cy="4" r="1.4" fill="currentColor" />
    <circle cx="10.5" cy="8" r="1.4" fill="currentColor" />
    <circle cx="5.5" cy="12" r="1.4" fill="currentColor" />
  </svg>
);

export const ThemeIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" />
    <path d="M8 2.5V13.5C11 13.5 13.5 11 13.5 8C13.5 5 11 2.5 8 2.5Z" fill="currentColor" />
  </svg>
);

export const SettingsIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="9" cy="9" r="2.6" />
    <path d="M9 2.2V3.8M9 14.2V15.8M2.2 9H3.8M14.2 9H15.8M4.2 4.2L5.3 5.3M12.7 12.7L13.8 13.8M13.8 4.2L12.7 5.3M5.3 12.7L4.2 13.8" />
  </svg>
);

export const CameraIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 6C2.5 5.2 3.2 4.5 4 4.5H5.8L7 3H11L12.2 4.5H14C14.8 4.5 15.5 5.2 15.5 6V13.5C15.5 14.3 14.8 15 14 15H4C3.2 15 2.5 14.3 2.5 13.5V6Z" />
    <circle cx="9" cy="9.5" r="2.6" />
  </svg>
);

export const SendIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M14 2L7 9M14 2L9.5 14L7 9L2 6.5L14 2Z" />
  </svg>
);

export const EyeIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 9C3.8 5.8 6.2 4.3 9 4.3C11.8 4.3 14.2 5.8 16 9C14.2 12.2 11.8 13.7 9 13.7C6.2 13.7 3.8 12.2 2 9Z" />
    <circle cx="9" cy="9" r="2.2" />
  </svg>
);

export const EyeOffIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3L15 15M7.2 4.6C7.8 4.4 8.4 4.3 9 4.3C11.8 4.3 14.2 5.8 16 9C15.3 10.2 14.4 11.2 13.5 12M5.2 5.9C3.9 6.7 2.8 7.8 2 9C3.8 12.2 6.2 13.7 9 13.7C10.2 13.7 11.3 13.4 12.3 12.9" />
  </svg>
);

export const KeyIcon: React.FC<IconProps> = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <circle cx="5.5" cy="8.5" r="3" />
    <path d="M8 7L14 3M12 4.5L13.5 6" />
  </svg>
);

export const WandIcon: React.FC<IconProps> = ({ size = 16 }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3.5 14.5L11.5 6.5M10 4L12.5 6.5M14 2.5V4.5M13 3.5H15M5 4V5.6M4.2 4.8H5.8M13.5 10.5V12.5M12.5 11.5H14.5" />
  </svg>
);

export const ArrowUpIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 12.5V3.5M4 7.5L8 3.5L12 7.5" />
  </svg>
);

export const ArrowDownIcon: React.FC<IconProps> = ({ size = 14 }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M8 3.5V12.5M4 8.5L8 12.5L12 8.5" />
  </svg>
);
