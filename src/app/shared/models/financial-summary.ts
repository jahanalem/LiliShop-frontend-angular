export interface FinancialSummary {
  treatment: 'Taxable' | 'SmallBusinessExempt';
  productDiscountMinor: number;
  orderDiscountMinor: number;
  netMinor: number;
  taxMinor: number;
  grossMinor: number;
  rates: { rateBps: number; netMinor: number; taxMinor: number; grossMinor: number }[];
}

// Validate the server's allocation in integer cents. Never recompute German tax in the browser.
export function validSummary(summary: FinancialSummary, totalMinor: number): boolean {
  const valid = (value: number) => Number.isSafeInteger(value) && value >= 0;
  const balanced = (row: Pick<FinancialSummary, 'netMinor' | 'taxMinor' | 'grossMinor'>) =>
    valid(row.netMinor) && valid(row.taxMinor) && valid(row.grossMinor) && row.netMinor + row.taxMinor === row.grossMinor;
  if (!['Taxable', 'SmallBusinessExempt'].includes(summary.treatment) ||
      !valid(summary.productDiscountMinor) || !valid(summary.orderDiscountMinor) ||
      !balanced(summary) || summary.grossMinor !== totalMinor || !Array.isArray(summary.rates) ||
      !summary.rates.length || new Set(summary.rates.map(row => row?.rateBps)).size !== summary.rates.length) return false;

  return summary.rates.every(row => row && balanced(row) && valid(row.rateBps) && row.rateBps <= 10000 &&
    (summary.treatment === 'Taxable' ? row.rateBps > 0 : row.rateBps === 0 && row.taxMinor === 0)) &&
    summary.rates.reduce((sum, row) => sum + row.taxMinor, 0) === summary.taxMinor &&
    summary.rates.reduce((sum, row) => sum + row.netMinor, 0) === summary.netMinor;
}

export function sameFinancials(a?: FinancialSummary | null, b?: FinancialSummary | null): boolean {
  if (a == null || b == null) return a == null && b == null;
  return validSummary(a, b.grossMinor) && validSummary(b, a.grossMinor) &&
    a.treatment === b.treatment && a.productDiscountMinor === b.productDiscountMinor &&
    a.orderDiscountMinor === b.orderDiscountMinor && a.rates.length === b.rates.length &&
    a.rates.every((row, i) => row.rateBps === b.rates[i].rateBps &&
      row.netMinor === b.rates[i].netMinor && row.taxMinor === b.rates[i].taxMinor);
}
