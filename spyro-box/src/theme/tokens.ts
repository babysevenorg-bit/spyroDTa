export const colors = {
  bg: '#262624',
  bgSidebar: '#1f1e1d',
  bgElev: '#30302e',
  bgInput: '#30302e',
  bgSunken: '#1a1a19',
  border: '#3a3a37',
  borderSoft: '#313130',
  text: '#f5f4ef',
  textDim: '#b3afa6',
  textFaint: '#83807a',
  accent: '#d97757',
  accentSoft: 'rgba(217, 119, 87, 0.14)',
  green: '#8fbf7f',
  red: '#e08c8c',
  blue: '#9bbfdd',
  yellow: '#e0b877',
  white: '#ffffff',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

export const type = {
  title: { fontSize: 28, fontWeight: '700' as const, color: colors.text },
  h2: { fontSize: 20, fontWeight: '700' as const, color: colors.text },
  body: { fontSize: 15, lineHeight: 22, color: colors.text },
  dim: { fontSize: 14, lineHeight: 20, color: colors.textDim },
  small: { fontSize: 12, lineHeight: 16, color: colors.textFaint },
  mono: { fontSize: 13, color: colors.textDim },
};
