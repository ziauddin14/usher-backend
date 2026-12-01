// A donor's field of life (Usher management, 1 Dec 2026): one main category per donor, no
// sub-category. Seed default of settings.donorCategories — the live settings document may hold its
// own list (getDonorCategories falls back to this).

export interface DonorCategoryDef {
  id: string;
  labelUr: string;
  labelRoman: string;
  order: number;
  /** The cultivated area is asked straight away (other categories: only when there is land). */
  land?: boolean | null;
}

const LIST: Omit<DonorCategoryDef, 'order'>[] = [
  { id: 'ziraat', labelUr: 'زراعت اور زمینداری', labelRoman: 'Ziraat aur zamindari', land: true },
  { id: 'karobar', labelUr: 'کاروبار اور صنعت', labelRoman: 'Karobar aur sanat' },
  { id: 'taleem', labelUr: 'تعلیم اور تدریس', labelRoman: 'Taleem aur tadrees' },
  {
    id: 'siyasat',
    labelUr: 'سیاست اور سماجی شخصیات',
    labelRoman: 'Siyasat aur samaji shakhsiyat',
  },
  {
    id: 'mulazmat',
    labelUr: 'پروفیشنلز اور ملازمت پیشہ',
    labelRoman: 'Professionals aur mulazmat pesha',
  },
  { id: 'overseas', labelUr: 'سمندر پار پاکستانی', labelRoman: 'Samandar paar Pakistani' },
  { id: 'other', labelUr: 'دیگر', labelRoman: 'Digar' },
];

export const DEFAULT_DONOR_CATEGORIES: DonorCategoryDef[] = LIST.map((c, i) => ({
  ...c,
  order: i + 1,
}));
