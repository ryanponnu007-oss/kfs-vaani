/**
 * KFS Vaani - Verified Lender Key Facts Statement (KFS) Data
 * Strictly deterministic: Source of truth for all voice & screen output.
 * RBI Digital Lending Compliance Demo Dataset.
 */

const LENDER_KFS_DATA = Object.freeze({
  loan_id: "KFS-2026-9921",
  borrower_name: "Radhika Nair",
  borrower_phone: "+91 98470 *****",
  lender_name: "Bharat Vikas Micro Credit (NBFC)",
  lender_rbi_registration: "RBI/N-14.03219",
  kfs_generated_at: "2026-11-20T18:30:00+05:30",
  
  // Strict figures mandated by specification
  loan_amount: 50000,
  processing_fee: 3000,
  net_disbursed: 47000,
  monthly_emi: 4600,
  tenure_months: 12,
  late_fee_per_day: 150,
  cooling_off_days: 3,
  foreclosure_charge: 0,
  
  // Supplementary terms for completeness
  annual_percentage_rate: "18.5% p.a.",
  first_emi_date: "05-Jan-2027",
  disbursal_bank_account: "State Bank of India (A/C ending in 4921)",
  disbursal_mode: "Instant IMPS / NEFT",
  
  // Verification flags
  is_verified_lender_data: true,
  data_integrity_hash: "sha256-e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
});

/**
 * Deterministic helper to format currency in Indian numbering system
 * @param {number} amount 
 * @returns {string} e.g. "₹50,000"
 */
function formatRupees(amount) {
  if (typeof amount !== 'number' || isNaN(amount)) return "₹0";
  return "₹" + amount.toLocaleString('en-IN');
}

/**
 * Deterministic late fee calculation
 * @param {number} days 
 * @returns {{ days: number, ratePerDay: number, totalLateFee: number, formula: string }}
 */
function calculateLateFee(days) {
  const safeDays = Math.max(0, parseInt(days, 10) || 0);
  const total = safeDays * LENDER_KFS_DATA.late_fee_per_day;
  return {
    days: safeDays,
    ratePerDay: LENDER_KFS_DATA.late_fee_per_day,
    totalLateFee: total,
    formula: `${safeDays} days × ${formatRupees(LENDER_KFS_DATA.late_fee_per_day)} = ${formatRupees(total)}`
  };
}

// Export for module or global use
if (typeof window !== 'undefined') {
  window.LENDER_KFS_DATA = LENDER_KFS_DATA;
  window.formatRupees = formatRupees;
  window.calculateLateFee = calculateLateFee;
}
