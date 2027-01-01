// U-070에서 쓰는 값
export type Quote = {
  quoteId: string
  sourceDocId?: string | null
  sourceSelectionRequired?: boolean // 첨부 PDF가 여럿이라 견적서를 골라야 함
  finalAmount: string | null
  fieldStatus: Record<string, { status?: string; evidence?: string } | undefined>
  sourceLocations: Record<string, string | { mail?: string; pdf?: string } | undefined>
}

export const BASIS: Record<string, string> = { BUSINESS_DAYS: '영업일', CALENDAR_DAYS: '달력일', UNKNOWN: '영업일인지 달력일인지 확인 안 됨' }

export const won = (v: string) => `${Number(v).toLocaleString('ko-KR')}원`
export const day = (v: string) => new Date(`${v}T00:00:00Z`).toLocaleDateString('ko-KR', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' })
export const place = (at: Quote['sourceLocations'][string]) => typeof at === 'string' ? at : at && [at.mail && `본문 ${at.mail}`, at.pdf && `PDF ${at.pdf}`].filter(Boolean).join(', ')
