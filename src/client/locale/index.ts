import { en } from '@/client/locale/en';
import { es } from '@/client/locale/es';

export const DICTIONARIES = { en, es };

export type LocaleId = keyof typeof DICTIONARIES;
