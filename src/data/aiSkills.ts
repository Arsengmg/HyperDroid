export type AiSkillCategory = 'Visual' | 'Motion' | 'Bisnis' | 'Audio' | 'Performa' | 'Kustom';

export interface AiSkill {
  id: string;
  name: string;
  category: AiSkillCategory;
  description: string;
  enabled: boolean;
  isBuiltIn: boolean;
  instruction: string;
}

const STORAGE_KEY = 'hyperdroid_ai_skills_v1';

const VALID_SKILL_CATEGORIES: ReadonlySet<AiSkillCategory> = new Set([
  'Visual',
  'Motion',
  'Bisnis',
  'Audio',
  'Performa',
  'Kustom'
]);

export const BUILT_IN_AI_SKILLS: AiSkill[] = [
  {
    id: 'skill-kinetic-type',
    name: 'Tipografi Kinetik',
    category: 'Visual',
    description: 'Teks headline besar, kontras tinggi, transisi masuk-keluar ritmis dan tajam di layar HP.',
    enabled: true,
    isBuiltIn: true,
    instruction:
      'Gunakan tipografi tebal berkarakter (ukuran headline besar 9vw–14vw), kontras tinggi terhadap latar, line-height rapat, serta transisi masuk-keluar kata/baris yang ritmis (slide mask, scale snap, stagger presisi) dan sangat mudah dibaca di layar HP portrait.'
  },
  {
    id: 'skill-jj-motion',
    name: 'JJ Motion & Beat Sync',
    category: 'Motion',
    description: 'Efek jedag-jedug, scale pulse, flash lembut, dan gerak kamera dinamis sinkron ketukan.',
    enabled: false,
    isBuiltIn: true,
    instruction:
      'Terapkan gerakan JJ (jedag-jedug) yang halus tapi bertenaga: micro scale pulse (1.00 -> 1.07 -> 1.00), subtle camera shake terukur, light flash/sweep tipis pada ketukan beat rutin (mis. setiap 0.5 detik atau 1.0 detik) yang dihitung murni secara matematis dari parameter waktu t.'
  },
  {
    id: 'skill-promo-umkm',
    name: 'Promo & UMKM',
    category: 'Bisnis',
    description: 'Susunan bersih untuk sorotan produk, harga coret, badge diskon, dan CTA mencolok.',
    enabled: false,
    isBuiltIn: true,
    instruction:
      'Susun layout komersial siap jualan: kartu produk utama di zona aman tengah, badge promo/diskon mencolok, harga asli dicoret rapi vs harga promo besar, daftar keunggulan singkat maksimal 3 poin, serta tombol/pill Call-To-Action yang jelas di bagian bawah.'
  },
  {
    id: 'skill-cinematic-dark',
    name: 'Sinematik & Glow Gelap',
    category: 'Visual',
    description: 'Palet obsidian gelap elegan, gradien atmosferik, vignette, dan aksen cahaya halus.',
    enabled: true,
    isBuiltIn: true,
    instruction:
      'Bangun nuansa gelap sinematik premium (obsidian #07080B / slate #101218), radial glow atmosferik berlapis, vignette lembut di tepi layar, garis border halus 1px transparan, serta partikel atau cahaya aksen elegan yang menjaga keterbacaan teks.'
  },
  {
    id: 'skill-infographic',
    name: 'Infografis & Counter Data',
    category: 'Visual',
    description: 'Animasi angka berjalan, bar chart atau progres halus, dan hierarki edukasi rapi.',
    enabled: false,
    isBuiltIn: true,
    instruction:
      'Sajikan data dalam bentuk visual terstruktur: animasi angka counter bertahap sesuai waktu t, progress bar / mini chart beranimasi mulus, kartu poin bernomor, dan jarak antar elemen lega agar informasi edukatif terasa modern dan cepat dipahami.'
  },
  {
    id: 'skill-audio-synth',
    name: 'Audio Beat Sintesis',
    category: 'Audio',
    description: 'Menambahkan kick, hi-hat, atau chime Web Audio API yang sinkron dengan babak animasi.',
    enabled: false,
    isBuiltIn: true,
    instruction:
      'Sertakan generator audio Web Audio API (window.AudioContext || window.webkitAudioContext) yang aktif tanpa error, selalu membaca audio.currentTime secara sinkron di tiap ketukan/babak animasi (mis. soft kick / hi-hat / chime bersih saat transisi) dan menjadwalkan node start/stop berbatas aman agar terekam utuh dari t=0 sampai TOTAL_DURATION.'
  },
  {
    id: 'skill-mobile-perf',
    name: 'Anti-Lag Mobile',
    category: 'Performa',
    description: 'Prioritaskan transform/opacity GPU, hindari filter blur raksasa yang memberatkan render.',
    enabled: true,
    isBuiltIn: true,
    instruction:
      'Optimalkan performa capture frame mobile: animasikan properti ramah GPU (transform: translate/scale/rotate dan opacity), hindari blur CSS raksasa (> 40px) pada layer bergerak atau ratusan node DOM yang tidak perlu, gunakan will-change secukupnya dan gambar vektor/canvas bersih.'
  }
];

export function loadAiSkills(): AiSkill[] {
  if (typeof localStorage === 'undefined') {
    return BUILT_IN_AI_SKILLS.map((s) => ({ ...s }));
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return BUILT_IN_AI_SKILLS.map((s) => ({ ...s }));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return BUILT_IN_AI_SKILLS.map((s) => ({ ...s }));
    }
    const byId = new Map<string, Partial<AiSkill>>();
    const customs: AiSkill[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object' || typeof item.id !== 'string') continue;
      if (item.isBuiltIn) {
        byId.set(item.id, item as Partial<AiSkill>);
      } else if (typeof item.name === 'string' && typeof item.instruction === 'string') {
        const cleanInst = item.instruction.trim();
        if (!cleanInst) continue;
        const cat =
          typeof item.category === 'string' && VALID_SKILL_CATEGORIES.has(item.category as AiSkillCategory)
            ? (item.category as AiSkillCategory)
            : 'Kustom';
        customs.push({
          id: item.id,
          name: item.name.trim().slice(0, 80) || 'Skill Kustom',
          category: cat,
          description: typeof item.description === 'string' ? item.description.trim().slice(0, 160) : 'Aturan gaya kustom.',
          enabled: Boolean(item.enabled),
          isBuiltIn: false,
          instruction: cleanInst
        });
      }
    }
    const mergedBuiltIns = BUILT_IN_AI_SKILLS.map((b) => {
      const saved = byId.get(b.id);
      return saved ? { ...b, enabled: Boolean(saved.enabled) } : { ...b };
    });
    return [...mergedBuiltIns, ...customs];
  } catch (err) {
    console.warn('[HyperDroid AI Skills] Gagal memuat skill tersimpan:', err);
    return BUILT_IN_AI_SKILLS.map((s) => ({ ...s }));
  }
}

export function saveAiSkills(skills: AiSkill[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(skills));
  } catch (err) {
    console.warn('[HyperDroid AI Skills] Gagal menyimpan skill:', err);
  }
}
