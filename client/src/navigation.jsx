import {
  LayoutDashboard, Camera, Clapperboard, SlidersHorizontal, ToggleLeft, Shuffle,
  Palette, AudioLines, LayoutGrid, ScrollText, Zap, FolderOpen, Focus,
  CircleDot, History, Cable, CalendarDays, LineChart, RadioTower, Globe2,
  Users, Settings, MonitorPlay, ExternalLink, Plus, Activity, Radio,
  ClipboardList, RotateCcw, Disc3, Layers, Megaphone,
} from 'lucide-react';

/**
 * Single source of truth for the studio shell, the command palette and
 * quick-switch menus. `icon` is a component so every surface renders the
 * same crisp 1.75px stroke icon instead of platform-dependent emoji.
 */
export const NAV_GROUPS = [
  {
    id: 'overview',
    label: 'Studio',
    items: [
      { path: '/dashboard', icon: LayoutDashboard, label: 'Command Center', blurb: 'Live overview, system health and activity' },
      { path: '/devices', icon: Camera, label: 'Devices', blurb: 'Pair and manage cameras and encoders' },
      { path: '/production', icon: MonitorPlay, label: 'Production', blurb: 'Multi-source live production surface' },
      { path: '/events', icon: CalendarDays, label: 'Events', blurb: 'Schedule, launch and wrap broadcasts' },
    ],
  },
  {
    id: 'control',
    label: 'Control Room',
    items: [
      { path: '/vmix', icon: SlidersHorizontal, label: 'vMix Control', blurb: 'Remote vMix bus, audio and PTZ controls' },
      { path: '/atem', icon: ToggleLeft, label: 'Blackmagic ATEM', blurb: 'Hardware switcher connection and buses' },
      { path: '/switchers', icon: Shuffle, label: 'Switcher Hub', blurb: 'Cross-brand switcher control' },
      { path: '/graphics', icon: Palette, label: 'Graphics Engine', blurb: 'Lower thirds, tickers and on-air overlays' },
      { path: '/audio', icon: AudioLines, label: 'Audio Mixer', blurb: 'Faders, pan, EQ and dynamics' },
      { path: '/multiview', icon: LayoutGrid, label: 'Multiview', blurb: 'Customisable source wall and tallies' },
      { path: '/macros', icon: Zap, label: 'Macros', blurb: 'One-tap sequences and automation' },
    ],
  },
  {
    id: 'sources',
    label: 'Sources & Capture',
    items: [
      { path: '/media', icon: FolderOpen, label: 'Media Manager', blurb: 'Upload, organise and playout media' },
      { path: '/ptz', icon: Focus, label: 'PTZ Control', blurb: 'Pan, tilt, zoom and camera presets' },
      { path: '/recording', icon: Disc3, label: 'Recording', blurb: 'Program and ISO recording setup' },
      { path: '/replay', icon: History, label: 'Instant Replay', blurb: 'Mark, clip and play back key moments' },
      { path: '/router', icon: Cable, label: 'Signal Router', blurb: 'Route SDI, HDMI, NDI and SRT signals' },
      { path: '/teleprompter', icon: ScrollText, label: 'Teleprompter', blurb: 'Scripts, scroll speed and mirror mode' },
    ],
  },
  {
    id: 'delivery',
    label: 'Audience & Delivery',
    items: [
      { path: '/streaming', icon: RadioTower, label: 'Streaming', blurb: 'Active streams and transport infrastructure' },
      { path: '/restream', icon: Globe2, label: 'Restream', blurb: 'Fan out to YouTube, Facebook and more' },
      { path: '/analytics', icon: LineChart, label: 'Analytics', blurb: 'Realtime bitrate, FPS and latency history' },
    ],
  },
  {
    id: 'admin',
    label: 'Workspace',
    items: [
      { path: '/users', icon: Users, label: 'Users', blurb: 'Crew accounts and role permissions' },
      { path: '/settings', icon: Settings, label: 'Settings', blurb: 'Workspace, streaming and network preferences' },
    ],
  },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((g) =>
  g.items.map((item) => ({ ...item, group: g.label, groupId: g.id }))
);

export function findNavItem(pathname) {
  return (
    NAV_ITEMS.find((item) => pathname === item.path) ||
    NAV_ITEMS.find((item) => pathname.startsWith(item.path + '/')) ||
    NAV_ITEMS[0]
  );
}

export const QUICK_ACTIONS = [
  { id: 'go-live', label: 'Open Program Output', hint: 'Clean feed for encoders', icon: ExternalLink, path: '/output/pgm', target: '_blank' },
  { id: 'new-event', label: 'Schedule an event', hint: 'Events', icon: CalendarDays, path: '/events' },
  { id: 'mobile-cam', label: 'Open mobile camera', hint: 'Browser stream · no app', icon: Camera, path: '/camera', target: '_blank' },
  { id: 'add-device', label: 'Pair a camera', hint: 'Devices', icon: Plus, path: '/devices' },
  { id: 'lower-third', label: 'Fire a graphic', hint: 'Graphics Engine', icon: Layers, path: '/graphics' },
  { id: 'restream', label: 'Add a restream destination', hint: 'Restream', icon: Megaphone, path: '/restream' },
  { id: 'health', label: 'Inspect system health', hint: 'Command Center', icon: Activity, path: '/dashboard' },
];

export const EXTRA_ICONS = { Radio, ClipboardList, RotateCcw };
