/// <reference types="react" />
import type { OprocketApi } from '@shared/types'
declare global {
  interface Window { oprocket: OprocketApi }
}
export {}
