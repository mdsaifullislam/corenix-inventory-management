/**
 * EMI calculation — single source of truth for the EMI calculator page
 * and its PDF plan.
 *
 * Consistency rules:
 * - The bank processing fee is financed: it is included in the monthly
 *   installment, the schedule and the total payable (never added only
 *   to the total).
 * - Schedule installments always sum exactly to `installmentsTotal`,
 *   and `totalPayable = downPayment + installmentsTotal` (the down
 *   payment is counted exactly once).
 * - No installment is ever negative; rounding remainder is spread
 *   ৳1 at a time over the first installments.
 * - Interest is charged on the financed principal only (not the fee).
 */

export type EmiScheme = 'zero_percent' | 'reducing_balance' | 'flat_rate';

/** One row of the charge table: Month | Charges | Installment | Overall Cost. */
export interface EmiChargeRow {
  months: number;
  chargePercent: number;
  /** Charge amount in taka = round(amount * chargePercent / 100). */
  charge: number;
  /** Monthly installment in taka = round(overallCost / months). */
  installment: number;
  /** amount + charge, exact. */
  overallCost: number;
}

/**
 * Charge-table calculation (the storefront calculator view): each tenure
 * has its own charge percent for the selected bank. Overall cost is
 * exact (amount + charge); the installment is rounded to the nearest
 * taka, so installment * months may differ from overall by a few taka.
 */
export function calculateEmiCharges(
  amount: number,
  tenures: number[],
  charges: Record<string, number>
): EmiChargeRow[] {
  const principal = Math.max(0, Math.round(amount) || 0);
  return tenures.map((months) => {
    const chargePercent = Math.max(0, charges[String(months)] ?? 0);
    const charge = Math.round((principal * chargePercent) / 100);
    const overallCost = principal + charge;
    return {
      months,
      chargePercent,
      charge,
      installment: months > 0 ? Math.round(overallCost / months) : overallCost,
      overallCost,
    };
  });
}

export interface EmiInput {
  /** Product price in taka. */
  price: number;
  /** Advance / down payment in taka (clamped to 0..price). */
  downPayment: number;
  /** Tenure in months (>= 1). Caller clamps to the bank maximum. */
  months: number;
  scheme: EmiScheme;
  /** Annual interest rate in percent (ignored for zero_percent). */
  annualRatePercent: number;
  /** One-time bank processing fee, percent of financed principal. */
  feePercent: number;
}

export interface EmiScheduleRow {
  month: number;
  beginningBalance: number;
  emi: number;
  /** Principal + fee repaid this month. */
  principal: number;
  interest: number;
  endingBalance: number;
}

export interface EmiResult {
  /** price - downPayment. */
  principal: number;
  /** Processing fee amount in taka. */
  fee: number;
  /** Nominal monthly installment (schedule rows may differ by ৳1). */
  monthlyEmi: number;
  totalInterest: number;
  /** Sum of all installments = principal + fee + totalInterest. */
  installmentsTotal: number;
  /** downPayment + installmentsTotal — everything the buyer pays. */
  totalPayable: number;
  schedule: EmiScheduleRow[];
}

/** Split an integer total into n near-equal, non-negative parts. */
function splitEqual(total: number, n: number): number[] {
  const base = Math.floor(total / n);
  const remainder = total - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < remainder ? 1 : 0));
}

export function calculateEmi(input: EmiInput): EmiResult {
  const price = Math.max(0, Math.round(input.price) || 0);
  const downPayment = Math.min(price, Math.max(0, Math.round(input.downPayment) || 0));
  const months = Math.max(1, Math.floor(input.months) || 1);
  const principal = price - downPayment;
  const feePercent = Math.max(0, input.feePercent || 0);
  const fee = principal > 0 ? Math.round((principal * feePercent) / 100) : 0;

  if (principal <= 0) {
    return {
      principal: 0,
      fee: 0,
      monthlyEmi: 0,
      totalInterest: 0,
      installmentsTotal: 0,
      totalPayable: downPayment,
      schedule: [],
    };
  }

  const financed = principal + fee; // amount repaid through installments, before interest
  const rate = input.scheme === 'zero_percent' ? 0 : Math.max(0, input.annualRatePercent || 0);
  const schedule: EmiScheduleRow[] = [];
  let totalInterest = 0;

  if (rate === 0 || input.scheme === 'flat_rate') {
    totalInterest =
      rate === 0 ? 0 : Math.round(principal * (rate / 100) * (months / 12));
    const installments = splitEqual(financed + totalInterest, months);
    const interests = splitEqual(totalInterest, months);
    let balance = financed;
    for (let m = 0; m < months; m++) {
      const interest = interests[m];
      const principalPart = installments[m] - interest;
      const ending = balance - principalPart;
      schedule.push({
        month: m + 1,
        beginningBalance: balance,
        emi: installments[m],
        principal: principalPart,
        interest,
        endingBalance: ending,
      });
      balance = ending;
    }
  } else {
    // Reducing balance: EMI formula on the principal, fee spread evenly.
    const r = rate / (12 * 100);
    const factor = Math.pow(1 + r, months);
    const loanEmi = Math.round((principal * r * factor) / (factor - 1));
    const feeParts = splitEqual(fee, months);
    let loanBalance = principal;
    let feeBalance = fee;
    for (let m = 0; m < months; m++) {
      const isLast = m === months - 1;
      const interest = Math.round(loanBalance * r);
      let loanPrincipal = isLast ? loanBalance : Math.min(loanBalance, Math.max(0, loanEmi - interest));
      // If rounding repaid the loan early, remaining rows are fee-only.
      if (!isLast && loanPrincipal >= loanBalance) loanPrincipal = loanBalance;
      const principalPart = loanPrincipal + feeParts[m];
      const beginning = loanBalance + feeBalance;
      loanBalance -= loanPrincipal;
      feeBalance -= feeParts[m];
      totalInterest += interest;
      schedule.push({
        month: m + 1,
        beginningBalance: beginning,
        emi: principalPart + interest,
        principal: principalPart,
        interest,
        endingBalance: loanBalance + feeBalance,
      });
    }
  }

  const installmentsTotal = schedule.reduce((sum, row) => sum + row.emi, 0);
  return {
    principal,
    fee,
    monthlyEmi: schedule[0]?.emi ?? 0,
    totalInterest,
    installmentsTotal,
    totalPayable: downPayment + installmentsTotal,
    schedule,
  };
}
