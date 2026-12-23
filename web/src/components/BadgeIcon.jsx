import {
  Award,
  BookOpen,
  CalendarCheck,
  Clock,
  Crown,
  Flame,
  Gem,
  Handshake,
  Heart,
  Lightbulb,
  Lock,
  Medal,
  Rocket,
  Sparkles,
  Star,
  Sunrise,
  Target,
  ThumbsUp,
  Trophy,
  Zap,
} from 'lucide-react';

// Rozet simgeleri: sunucudaki sabit liste (api/src/services/badges.js ICONS) ile aynı adlar
export const BADGE_ICONS = {
  award: Award,
  star: Star,
  trophy: Trophy,
  medal: Medal,
  crown: Crown,
  rocket: Rocket,
  heart: Heart,
  lightbulb: Lightbulb,
  sparkles: Sparkles,
  target: Target,
  'thumbs-up': ThumbsUp,
  zap: Zap,
  'book-open': BookOpen,
  flame: Flame,
  gem: Gem,
  sunrise: Sunrise,
  clock: Clock,
  'calendar-check': CalendarCheck,
  handshake: Handshake,
};

// Tailwind sınıfları tam yazılır (derleyici dinamik sınıf adlarını göremez)
export const BADGE_COLORS = {
  indigo: {
    label: 'Mavi-mor',
    bg: 'bg-indigo-100',
    text: 'text-indigo-700',
    ring: 'ring-indigo-300',
    dot: 'bg-indigo-500',
  },
  emerald: {
    label: 'Yeşil',
    bg: 'bg-emerald-100',
    text: 'text-emerald-700',
    ring: 'ring-emerald-300',
    dot: 'bg-emerald-500',
  },
  amber: { label: 'Turuncu', bg: 'bg-amber-100', text: 'text-amber-700', ring: 'ring-amber-300', dot: 'bg-amber-500' },
  rose: { label: 'Pembe', bg: 'bg-rose-100', text: 'text-rose-700', ring: 'ring-rose-300', dot: 'bg-rose-500' },
  sky: { label: 'Gök mavisi', bg: 'bg-sky-100', text: 'text-sky-700', ring: 'ring-sky-300', dot: 'bg-sky-500' },
  violet: { label: 'Mor', bg: 'bg-violet-100', text: 'text-violet-700', ring: 'ring-violet-300', dot: 'bg-violet-500' },
  slate: { label: 'Gri', bg: 'bg-slate-200', text: 'text-slate-700', ring: 'ring-slate-300', dot: 'bg-slate-500' },
};

// Yuvarlak rozet simgesi. locked: gri ve kilit işaretli (henüz kazanılmadı)
export default function BadgeIcon({ icon, color, locked = false, size = 'md', title }) {
  const Icon = BADGE_ICONS[icon] || Award;
  const c = BADGE_COLORS[color] || BADGE_COLORS.indigo;
  const box = size === 'sm' ? 'h-7 w-7' : 'h-12 w-12';
  const glyph = size === 'sm' ? 'h-4 w-4' : 'h-6 w-6';
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center rounded-full ring-2 ${box} ${
        locked ? 'bg-slate-100 text-slate-400 ring-slate-200' : `${c.bg} ${c.text} ${c.ring}`
      }`}
      title={title}
      aria-hidden={title ? undefined : 'true'}
    >
      <Icon className={glyph} />
      {locked && size !== 'sm' && (
        <span className="absolute -bottom-1 -right-1 rounded-full bg-white p-0.5 text-slate-500 shadow">
          <Lock className="h-3 w-3" />
        </span>
      )}
    </span>
  );
}
