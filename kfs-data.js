/**
 * KFS Vaani - Verified Lender Key Facts Statement (KFS) Data
 * Strictly deterministic: Source of truth for all voice & screen output.
 * RBI Digital Lending Compliance Demo Dataset.
 * Includes exact IRR-based RBI APR solver, APR mismatch detection, cooling-off payoff math,
 * and multi-loan presets for Judge Inspector verification.
 */

const RBI_REGULATORY_BASELINES = Object.freeze([
  "RBI KFS Circular Apr 15, 2024 (RBI/2024-25/18)",
  "RBI Digital Lending Master Directions Nov 28, 2025 (DOR.CRE.REC.266)",
  "RBI Microfinance Master Directions Nov 28, 2025 (DOR.MCS.REC.281)",
  "RBI Penal Charges Fair Lending Practice (RBI/2023-24/53)",
  "RBI Dark Patterns & Mis-selling Amendment Jun 15, 2026 (DOR.MCS.REC.102)",
  "RBI RAAI Guidance Dec 10, 2026 (RBI/2026-27/327)"
]);

function computeKfsIntegrityHash(kfsCore) {
  const payload = JSON.stringify({
    loan_id: kfsCore.loan_id || '',
    unique_proposal_id: kfsCore.unique_proposal_id || '',
    loan_amount: Number(kfsCore.loan_amount || 0),
    processing_fee: Number(kfsCore.processing_fee || 0),
    net_disbursed: Number(kfsCore.net_disbursed || 0),
    monthly_emi: Number(kfsCore.monthly_emi || 0),
    tenure_months: Number(kfsCore.tenure_months || 0),
    repayment_frequency: String(kfsCore.repayment_frequency || 'monthly'),
    late_fee_per_day: Number(kfsCore.late_fee_per_day || 0),
    cooling_off_days: Number(kfsCore.cooling_off_days || 0),
    foreclosure_charge: Number(kfsCore.foreclosure_charge || 0),
    annual_percentage_rate: String(kfsCore.annual_percentage_rate || '')
  });
  return `sha256-${sha256HexSync(payload)}`;
}

function freezeKfsWithIntegrityHash(kfsObj) {
  const hash = (kfsObj.data_integrity_hash && !String(kfsObj.data_integrity_hash).includes('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'))
    ? kfsObj.data_integrity_hash
    : computeKfsIntegrityHash(kfsObj);
  return Object.freeze({
    ...kfsObj,
    data_integrity_hash: hash
  });
}

const LENDER_KFS_DATA = freezeKfsWithIntegrityHash({
  loan_id: "KFS-2026-9921",
  unique_proposal_id: "PROP-BVMC-2026-9921",
  borrower_id: "BRW-9921",
  borrower_name: "Radhika Nair",
  borrower_phone: "+91 98470 *****",
  lender_name: "Bharat Vikas Micro Credit (NBFC)",
  lender_rbi_registration: "RBI/N-14.03219",
  loan_category: "microfinance",
  interest_type: "fixed",
  repayment_frequency: "monthly",
  processing_fee_retention_policy: "proportionate_retained",
  kfs_generated_at: "2026-11-20T18:30:00+05:30",
  kfs_validity_working_days: 3,

  // Strict figures mandated by specification
  loan_amount: 50000,
  processing_fee: 3000,
  net_disbursed: 47000,
  monthly_emi: 4600,
  tenure_months: 12,
  late_fee_per_day: 150,
  cooling_off_days: 3,
  foreclosure_charge: 0,

  // Supplementary & RBI compliance terms
  annual_percentage_rate: "18.5% p.a.",
  nominal_interest_rate: "18.5% p.a.",
  declared_monthly_income: 15000,
  existing_monthly_emis: 0,
  first_emi_date: "05-Jan-2027",
  disbursal_bank_account: "State Bank of India (A/C ending in 4921)",
  disbursal_mode: "Instant IMPS / NEFT",
  direct_bank_disbursal_verified: true,
  cims_dla_verified: true,
  penal_charges_capitalized: false,
  recovery_hours_compliant: true,
  dpdp_consent_revocable: true,
  rbios_30_day_sla: true,
  grievance_redressal_officer: Object.freeze({
    name: "Meera Menon",
    designation: "Principal Nodal / Grievance Redressal Officer (GRO)",
    phone: "+91 1800-419-5521",
    email: "gro@bharatvikas-demo.in"
  }),
  regulatory_baselines: RBI_REGULATORY_BASELINES,

  // Verification flags
  is_verified_lender_data: true
});

const SAMPLE_KFS_PROFILES = Object.freeze([
  LENDER_KFS_DATA,
  freezeKfsWithIntegrityHash({
    loan_id: "KFS-2026-4410",
    unique_proposal_id: "PROP-BVMC-2026-4410",
    borrower_id: "BRW-4410",
    borrower_name: "Suresh Kumar",
    borrower_phone: "+91 98210 *****",
    lender_name: "Bharat Vikas Micro Credit (NBFC)",
    lender_rbi_registration: "RBI/N-14.03219",
    loan_category: "microfinance",
    interest_type: "fixed",
    repayment_frequency: "monthly",
    processing_fee_retention_policy: "proportionate_retained",
    kfs_generated_at: "2026-12-01T10:15:00+05:30",
    kfs_validity_working_days: 3,
    loan_amount: 25000,
    processing_fee: 1000,
    net_disbursed: 24000,
    monthly_emi: 2300,
    tenure_months: 12,
    late_fee_per_day: 100,
    cooling_off_days: 3,
    foreclosure_charge: 0,
    annual_percentage_rate: "26.62% p.a.",
    nominal_interest_rate: "18.67% p.a.",
    declared_monthly_income: 7000,
    existing_monthly_emis: 1500,
    first_emi_date: "10-Jan-2027",
    disbursal_bank_account: "Canara Bank (A/C ending in 7182)",
    disbursal_mode: "Instant IMPS",
    direct_bank_disbursal_verified: true,
    cims_dla_verified: true,
    penal_charges_capitalized: false,
    recovery_hours_compliant: true,
    dpdp_consent_revocable: true,
    rbios_30_day_sla: true,
    grievance_redressal_officer: Object.freeze({
      name: "Meera Menon",
      designation: "Principal Nodal / Grievance Redressal Officer (GRO)",
      phone: "+91 1800-419-5521",
      email: "gro@bharatvikas-demo.in"
    }),
    regulatory_baselines: RBI_REGULATORY_BASELINES,
    is_verified_lender_data: true
  }),
  freezeKfsWithIntegrityHash({
    loan_id: "KFS-2026-7835",
    unique_proposal_id: "PROP-JSFL-2026-7835",
    borrower_id: "BRW-7835",
    borrower_name: "Lakshmi Devi",
    borrower_phone: "+91 94431 *****",
    lender_name: "Janata Sahayog Finance Ltd (NBFC)",
    lender_rbi_registration: "RBI/N-11.08412",
    loan_category: "microfinance",
    interest_type: "fixed",
    repayment_frequency: "monthly",
    processing_fee_retention_policy: "refunded_in_full",
    kfs_generated_at: "2026-12-05T14:45:00+05:30",
    kfs_validity_working_days: 5,
    loan_amount: 100000,
    processing_fee: 4000,
    net_disbursed: 96000,
    monthly_emi: 6400,
    tenure_months: 18,
    late_fee_per_day: 250,
    cooling_off_days: 5,
    foreclosure_charge: 0,
    annual_percentage_rate: "23.93% p.a.",
    nominal_interest_rate: "18.41% p.a.",
    declared_monthly_income: 22000,
    existing_monthly_emis: 0,
    first_emi_date: "01-Feb-2027",
    disbursal_bank_account: "Indian Bank (A/C ending in 3054)",
    disbursal_mode: "NEFT / RTGS",
    direct_bank_disbursal_verified: true,
    cims_dla_verified: true,
    penal_charges_capitalized: false,
    recovery_hours_compliant: true,
    dpdp_consent_revocable: true,
    rbios_30_day_sla: true,
    grievance_redressal_officer: Object.freeze({
      name: "Arvind Subramanian",
      designation: "Grievance Redressal Officer (GRO)",
      phone: "+91 1800-209-7744",
      email: "nodal@janatasahayog-demo.in"
    }),
    regulatory_baselines: RBI_REGULATORY_BASELINES,
    is_verified_lender_data: true
  })
]);

let activeKFSData = LENDER_KFS_DATA;

/**
 * Validate and normalize a custom or preset KFS object deterministically
 * @param {Object} raw
 * @returns {Object}
 */
function normalizeKFS(raw) {
  if (!raw || typeof raw !== 'object') return LENDER_KFS_DATA;
  const loanAmount = Number(raw.loan_amount);
  const processingFee = Number(raw.processing_fee);
  const monthlyEmi = Number(raw.monthly_emi);
  const tenureMonths = parseInt(raw.tenure_months, 10);
  const lateFeePerDay = Number(raw.late_fee_per_day);
  const coolingOffDays = parseInt(raw.cooling_off_days, 10);
  const foreclosureCharge = Number(raw.foreclosure_charge);
  const validityDays = parseInt(raw.kfs_validity_working_days, 10);

  if (
    !Number.isFinite(loanAmount) || loanAmount <= 0 ||
    !Number.isFinite(monthlyEmi) || monthlyEmi <= 0 ||
    !Number.isFinite(tenureMonths) || tenureMonths <= 0
  ) {
    throw new Error("KFS JSON must include positive numeric loan_amount, monthly_emi, and tenure_months.");
  }

  const safeFee = Number.isFinite(processingFee) && processingFee >= 0 ? processingFee : 0;
  const rawNet = Number(raw.net_disbursed);
  const netDisbursed = (Number.isFinite(rawNet) && rawNet > 0) ? rawNet : Math.max(0, loanAmount - safeFee);
  const rawGro = (raw.grievance_redressal_officer && typeof raw.grievance_redressal_officer === 'object')
    ? raw.grievance_redressal_officer
    : null;
  const repaymentFreqRaw = String(raw.repayment_frequency || 'monthly').toLowerCase();
  const repaymentFreq = ['monthly', 'fortnightly', 'weekly'].includes(repaymentFreqRaw) ? repaymentFreqRaw : 'monthly';
  const retentionRaw = String(raw.processing_fee_retention_policy || 'proportionate_retained').toLowerCase();
  const retentionPolicy = ['proportionate_retained', 'refunded_in_full'].includes(retentionRaw)
    ? retentionRaw
    : 'proportionate_retained';

  const normalizedObj = {
    loan_id: String(raw.loan_id || "KFS-CUSTOM-0001"),
    unique_proposal_id: raw.unique_proposal_id ? String(raw.unique_proposal_id) : null,
    borrower_id: String(raw.borrower_id || raw.loan_id || "KFS-CUSTOM-0001"),
    borrower_name: String(raw.borrower_name || "Borrower"),
    borrower_phone: String(raw.borrower_phone || "+91 90000 *****"),
    lender_name: String(raw.lender_name || LENDER_KFS_DATA.lender_name),
    lender_rbi_registration: raw.lender_rbi_registration ? String(raw.lender_rbi_registration) : null,
    loan_category: String(raw.loan_category || "microfinance"),
    interest_type: String(raw.interest_type || "fixed"),
    repayment_frequency: repaymentFreq,
    processing_fee_retention_policy: retentionPolicy,
    kfs_generated_at: String(raw.kfs_generated_at || new Date().toISOString()),
    kfs_validity_working_days: Number.isFinite(validityDays) && validityDays > 0 ? validityDays : 0,
    loan_amount: loanAmount,
    processing_fee: safeFee,
    net_disbursed: netDisbursed,
    monthly_emi: monthlyEmi,
    tenure_months: tenureMonths,
    late_fee_per_day: Number.isFinite(lateFeePerDay) && lateFeePerDay >= 0 ? lateFeePerDay : LENDER_KFS_DATA.late_fee_per_day,
    cooling_off_days: Number.isFinite(coolingOffDays) && coolingOffDays >= 0 ? coolingOffDays : 0,
    foreclosure_charge: Number.isFinite(foreclosureCharge) && foreclosureCharge >= 0 ? foreclosureCharge : 0,
    annual_percentage_rate: String(raw.annual_percentage_rate || "N/A"),
    nominal_interest_rate: String(raw.nominal_interest_rate || raw.annual_percentage_rate || "N/A"),
    declared_monthly_income: Number.isFinite(Number(raw.declared_monthly_income)) && Number(raw.declared_monthly_income) > 0
      ? Number(raw.declared_monthly_income)
      : null,
    existing_monthly_emis: Number.isFinite(Number(raw.existing_monthly_emis)) && Number(raw.existing_monthly_emis) >= 0
      ? Number(raw.existing_monthly_emis)
      : 0,
    first_emi_date: String(raw.first_emi_date || LENDER_KFS_DATA.first_emi_date),
    disbursal_bank_account: String(raw.disbursal_bank_account || "[UNVERIFIED_ACCOUNT]"),
    disbursal_mode: String(raw.disbursal_mode || LENDER_KFS_DATA.disbursal_mode),
    // Strict DPDP / RBI compliance: NEVER auto-default missing boolean disclosures to true!
    direct_bank_disbursal_verified: typeof raw.direct_bank_disbursal_verified === 'boolean' ? raw.direct_bank_disbursal_verified : null,
    cims_dla_verified: typeof raw.cims_dla_verified === 'boolean' ? raw.cims_dla_verified : null,
    penal_charges_capitalized: typeof raw.penal_charges_capitalized === 'boolean' ? raw.penal_charges_capitalized : false,
    recovery_hours_compliant: typeof raw.recovery_hours_compliant === 'boolean' ? raw.recovery_hours_compliant : null,
    dpdp_consent_revocable: typeof raw.dpdp_consent_revocable === 'boolean' ? raw.dpdp_consent_revocable : null,
    rbios_30_day_sla: typeof raw.rbios_30_day_sla === 'boolean' ? raw.rbios_30_day_sla : null,
    grievance_redressal_officer: rawGro ? Object.freeze({
      name: String(rawGro.name || ''),
      designation: String(rawGro.designation || 'Grievance Redressal Officer (GRO)'),
      phone: String(rawGro.phone || ''),
      email: String(rawGro.email || '')
    }) : null,
    regulatory_baselines: Array.isArray(raw.regulatory_baselines) ? Object.freeze([...raw.regulatory_baselines]) : RBI_REGULATORY_BASELINES,
    is_verified_lender_data: Boolean(raw.is_verified_lender_data === true)
  };
  return freezeKfsWithIntegrityHash({
    ...normalizedObj,
    data_integrity_hash: raw.data_integrity_hash ? String(raw.data_integrity_hash) : undefined
  });
}

function getActiveKFS() {
  return activeKFSData;
}

function setActiveKFS(kfsObj) {
  activeKFSData = normalizeKFS(kfsObj);
  return activeKFSData;
}

/**
 * Deterministic helper to format currency in Indian numbering system
 * @param {number} amount
 * @returns {string} e.g. "₹50,000"
 */
function formatRupees(amount) {
  if (typeof amount !== 'number' || isNaN(amount)) return "₹0";
  return "₹" + amount.toLocaleString('en-IN');
}

const REPAYMENT_PERIODS_PER_YEAR = Object.freeze({
  monthly: 12,
  fortnightly: 26,
  weekly: 52
});

/**
 * Deterministic IRR Solver per RBI KFS Circular (Apr 15, 2024 / DOR.CRE.REC.266)
 * Solves for period IRR r where Sum_{k=1..T} EMI / (1+r)^k = netDisbursed,
 * and returns annualized RBI APR = round(r * periodsPerYear * 100, 2).
 * Supports repaymentFrequency: 'monthly' (×12), 'fortnightly' (×26), 'weekly' (×52).
 * Example: (47000, 4600, 12, 'monthly') => 30.78
 */
function calculateEffectiveAPR(netDisbursed, monthlyEmi, tenureInstallments, repaymentFrequency = 'monthly') {
  const pv = Number(netDisbursed);
  const pmt = Number(monthlyEmi);
  const n = parseInt(tenureInstallments, 10);
  const freqKey = String(repaymentFrequency || 'monthly').toLowerCase();
  const periodsPerYear = REPAYMENT_PERIODS_PER_YEAR[freqKey] || 12;

  if (!Number.isFinite(pv) || !Number.isFinite(pmt) || !Number.isFinite(n) || pv <= 0 || pmt <= 0 || n <= 0) {
    return 0;
  }
  if (pmt * n <= pv) {
    return 0;
  }

  let lo = 0;
  let hi = 1.0; // up to 100% per period
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const calcPv = mid === 0 ? pmt * n : pmt * (1 - Math.pow(1 + mid, -n)) / mid;
    if (calcPv > pv) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  const periodRate = (lo + hi) / 2;
  return Number((periodRate * periodsPerYear * 100).toFixed(2));
}

function parsePrintedAprNumeric(aprStr) {
  if (typeof aprStr === 'number' && Number.isFinite(aprStr)) return aprStr;
  const match = String(aprStr || '').match(/(\d+(?:\.\d+)?)/);
  return match ? parseFloat(match[1]) : null;
}

/**
 * Deterministic late fee calculation
 * @param {number} days
 * @param {Object} [kfs]
 * @returns {{ days: number, ratePerDay: number, totalLateFee: number, formula: string }}
 */
function calculateLateFee(days, kfs) {
  const active = kfs || getActiveKFS();
  const safeDays = Math.max(0, parseInt(days, 10) || 0);
  const rate = active.late_fee_per_day;
  const total = safeDays * rate;
  return {
    days: safeDays,
    ratePerDay: rate,
    totalLateFee: total,
    formula: `${safeDays} days × ${formatRupees(rate)} = ${formatRupees(total)}`
  };
}

/**
 * Deterministic RBI Cooling-Off Exit Payoff Calculator (DOR.CRE.REC.266 §11(2))
 * Supports processing_fee_retention_policy: "proportionate_retained" | "refunded_in_full".
 * @param {number} daysHeld
 * @param {Object} [kfs]
 * @param {string} [policyOverride]
 */
function calculateCoolingOffPayoff(daysHeld, kfs, policyOverride = null) {
  const active = kfs || getActiveKFS();
  const safeDays = Math.max(0, parseInt(daysHeld, 10) || 0);
  const freq = String(active.repayment_frequency || 'monthly').toLowerCase();
  const effectiveApr = calculateEffectiveAPR(active.net_disbursed, active.monthly_emi, active.tenure_months, freq);
  const parsedNominal = parsePrintedAprNumeric(active.nominal_interest_rate);
  const nominalIrr = calculateEffectiveAPR(active.loan_amount, active.monthly_emi, active.tenure_months, freq);
  const nominalRate = parsedNominal !== null ? parsedNominal : (nominalIrr > 0 ? nominalIrr : effectiveApr);

  const principal = active.net_disbursed;
  const policyRaw = String(policyOverride || active.processing_fee_retention_policy || 'proportionate_retained').toLowerCase();
  const policy = policyRaw === 'refunded_in_full' ? 'refunded_in_full' : 'proportionate_retained';
  const daysPerPeriod = freq === 'weekly' ? 7 : (freq === 'fortnightly' ? 14 : 30);
  const totalTermDays = Math.max(1, Number(active.tenure_months || 12) * daysPerPeriod);
  const processingFee = Number(active.processing_fee || 0);
  const retainedProcessingFee = policy === 'proportionate_retained'
    ? Math.round(processingFee * Math.min(1, safeDays / totalTermDays))
    : 0;
  const refundedProcessingFee = Math.max(0, processingFee - retainedProcessingFee);

  // Avoid double-counting processing fees: when pro-rata fee is retained and fee > 0,
  // apply nominal interest rate; fall back to effectiveApr only when fees are 0 or refunded in full.
  const appliedRate = (policy === 'proportionate_retained' && processingFee > 0)
    ? nominalRate
    : effectiveApr;
  const proportionateInterest = Math.round(principal * (appliedRate / 100) * (safeDays / 365));
  const totalPayoff = principal + proportionateInterest + retainedProcessingFee;
  const withinCoolingOff = safeDays <= active.cooling_off_days;

  return {
    daysHeld: safeDays,
    coolingOffWindowDays: active.cooling_off_days,
    withinCoolingOff: withinCoolingOff,
    disbursedPrincipal: principal,
    effectiveAprPercent: effectiveApr,
    appliedRatePercent: appliedRate,
    nominalRatePercent: nominalRate,
    proportionateInterest: proportionateInterest,
    processingFeeRetentionPolicy: policy,
    retainedProcessingFee: retainedProcessingFee,
    refundedProcessingFee: refundedProcessingFee,
    penalty: 0,
    totalPayoff: totalPayoff,
    formula: policy === 'proportionate_retained'
      ? `${formatRupees(principal)} + (${formatRupees(principal)} × ${appliedRate}% × ${safeDays}/365 = ${formatRupees(proportionateInterest)}) + ${formatRupees(retainedProcessingFee)} pro-rata fee (${formatRupees(refundedProcessingFee)} refunded) + ₹0 penalty = ${formatRupees(totalPayoff)}`
      : `${formatRupees(principal)} + (${formatRupees(principal)} × ${appliedRate}% × ${safeDays}/365 = ${formatRupees(proportionateInterest)}) + ₹0 fee (${formatRupees(refundedProcessingFee)} refunded) + ₹0 penalty = ${formatRupees(totalPayoff)}`
  };
}

function parseCalendarDateUtc(dateInput) {
  const s = String(dateInput || '').trim();
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return Date.UTC(parseInt(isoMatch[1], 10), parseInt(isoMatch[2], 10) - 1, parseInt(isoMatch[3], 10));
  }
  const dmyMatch = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  if (dmyMatch) {
    const months = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
    const m = months[dmyMatch[2].toLowerCase()];
    if (m !== undefined) {
      return Date.UTC(parseInt(dmyMatch[3], 10), m, parseInt(dmyMatch[1], 10));
    }
  }
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? NaN : Date.UTC(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

/**
 * Deterministic Broken-Period Interest (BPI) Calculator
 * Computes calendar gap between disbursal (kfs_generated_at) and first_emi_date.
 */
function calculateBrokenPeriodInterest(kfs) {
  const active = kfs || getActiveKFS();
  const freq = String(active.repayment_frequency || 'monthly').toLowerCase();
  const cycleDays = freq === 'weekly' ? 7 : (freq === 'fortnightly' ? 14 : 30);
  const startUtc = parseCalendarDateUtc(active.kfs_generated_at);
  const endUtc = parseCalendarDateUtc(active.first_emi_date);
  let totalFirstCycleDays = cycleDays;
  if (!Number.isNaN(startUtc) && !Number.isNaN(endUtc)) {
    const diff = Math.round((endUtc - startUtc) / 86400000);
    if (diff > 0) totalFirstCycleDays = diff;
  }
  const extraBrokenDays = Math.max(0, totalFirstCycleDays - cycleDays);
  const nomRate = parsePrintedAprNumeric(active.nominal_interest_rate || active.annual_percentage_rate) || 18.5;
  const brokenPeriodInterest = Math.round(active.loan_amount * (nomRate / 100) * (extraBrokenDays / 365));
  return {
    disbursal_date: String(active.kfs_generated_at || '').slice(0, 10),
    first_emi_date: active.first_emi_date,
    first_cycle_days: totalFirstCycleDays,
    standard_cycle_days: cycleDays,
    broken_period_days: extraBrokenDays,
    nominal_rate_percent: nomRate,
    broken_period_interest: brokenPeriodInterest,
    note: extraBrokenDays > 0
      ? `${totalFirstCycleDays}-day first cycle (${extraBrokenDays} broken-period days above ${cycleDays}d cycle) -> ~${formatRupees(brokenPeriodInterest)} BPI at ${nomRate}% p.a.`
      : `Standard ${cycleDays}-day first cycle (₹0 broken-period interest).`
  };
}

/**
 * Deterministic RBI Annex C Repayment Amortisation Summary
 */
function generateAmortisationSummary(kfs) {
  const active = kfs || getActiveKFS();
  const freq = String(active.repayment_frequency || 'monthly').toLowerCase();
  const periodsPerYear = REPAYMENT_PERIODS_PER_YEAR[freq] || 12;
  const nominalApr = calculateEffectiveAPR(active.loan_amount, active.monthly_emi, active.tenure_months, freq);
  const periodRate = (nominalApr / 100) / periodsPerYear;
  let balance = Number(active.loan_amount || 0);
  const rows = [];
  const totalPeriods = parseInt(active.tenure_months, 10) || 12;

  for (let i = 1; i <= totalPeriods; i++) {
    const interestPart = Math.round(balance * periodRate);
    let principalPart = Math.round(active.monthly_emi - interestPart);
    if (i === totalPeriods || principalPart > balance) {
      principalPart = Math.max(0, balance);
    }
    const closing = Math.max(0, balance - principalPart);
    rows.push({
      installment: i,
      opening_principal: balance,
      emi: active.monthly_emi,
      principal_component: principalPart,
      interest_component: Math.max(0, active.monthly_emi - principalPart),
      closing_principal: closing
    });
    balance = closing;
  }

  return {
    interest_type: active.interest_type || 'fixed',
    repayment_frequency: freq,
    total_installments: totalPeriods,
    nominal_reducing_rate_percent: nominalApr,
    first_installment: rows[0] || null,
    midpoint_installment: rows[Math.floor((rows.length - 1) / 2)] || null,
    final_installment: rows[rows.length - 1] || null,
    schedule: rows
  };
}

/**
 * Deterministic 50% FOIR (Fixed Obligation to Income Ratio) Debt-Burden Check
 * RBI Microfinance / Responsible Digital Lending guideline caps total monthly EMIs at 50% of household income.
 * @param {Object} [kfs]
 * @param {number|null} [monthlyIncomeOverride]
 * @param {number|null} [existingEmisOverride]
 */
function calculateFOIR(kfs, monthlyIncomeOverride = null, existingEmisOverride = null) {
  const active = kfs || getActiveKFS();
  const incomeRaw = monthlyIncomeOverride !== null && monthlyIncomeOverride !== undefined
    ? Number(monthlyIncomeOverride)
    : Number(active.declared_monthly_income || 0);
  const existingRaw = existingEmisOverride !== null && existingEmisOverride !== undefined
    ? Number(existingEmisOverride)
    : Number(active.existing_monthly_emis || 0);
  const income = Number.isFinite(incomeRaw) && incomeRaw > 0 ? incomeRaw : 0;
  const existingEmis = Number.isFinite(existingRaw) && existingRaw >= 0 ? existingRaw : 0;
  const totalMonthlyObligations = existingEmis + active.monthly_emi;
  const foirPercent = income > 0 ? Number(((totalMonthlyObligations / income) * 100).toFixed(2)) : null;
  const exceeds50Percent = foirPercent !== null && foirPercent > 50;

  return {
    declared_monthly_income: income,
    existing_monthly_emis: existingEmis,
    new_loan_emi: active.monthly_emi,
    total_monthly_obligations: totalMonthlyObligations,
    foir_percent: foirPercent,
    rbi_foir_cap_percent: 50,
    exceeds_50_percent: exceeds50Percent,
    alert_message: exceeds50Percent
      ? `50% FOIR Debt-Burden Alert: Total monthly EMIs (${formatRupees(totalMonthlyObligations)}/mo) equal ${foirPercent}% of declared household income (${formatRupees(income)}), exceeding the 50% RBI limit.`
      : null
  };
}

/**
 * Deterministic loan cost, IRR APR, & mismatch checker
 * @param {Object} [kfs]
 * @returns {Object}
 */
function calculateLoanSummary(kfs) {
  const active = kfs || getActiveKFS();
  const freq = String(active.repayment_frequency || 'monthly').toLowerCase();
  const totalRepayable = active.monthly_emi * active.tenure_months;
  const totalCreditCost = totalRepayable - active.net_disbursed;
  const totalInterest = totalRepayable - active.loan_amount;

  const nominalIrrPercent = calculateEffectiveAPR(active.loan_amount, active.monthly_emi, active.tenure_months, freq);
  const effectiveAprPercent = calculateEffectiveAPR(active.net_disbursed, active.monthly_emi, active.tenure_months, freq);
  const effectiveAprFormatted = `${effectiveAprPercent}% p.a.`;
  const printedAprPercent = parsePrintedAprNumeric(active.annual_percentage_rate);
  const aprMismatchWarning = (
    printedAprPercent !== null &&
    effectiveAprPercent > 0 &&
    (printedAprPercent + 0.25) < effectiveAprPercent
  );
  const aprMismatchMessage = aprMismatchWarning
    ? `APR Mismatch Warning: Printed APR (${active.annual_percentage_rate}) is lower than true all-inclusive RBI IRR APR (${effectiveAprFormatted}) due to ${formatRupees(active.processing_fee)} upfront fee.`
    : null;
  const foir = calculateFOIR(active);
  const brokenPeriod = calculateBrokenPeriodInterest(active);
  const amortisation = generateAmortisationSummary(active);

  return {
    loan_id: active.loan_id,
    loan_amount: active.loan_amount,
    processing_fee: active.processing_fee,
    net_disbursed: active.net_disbursed,
    monthly_emi: active.monthly_emi,
    tenure_months: active.tenure_months,
    repayment_frequency: freq,
    interest_type: active.interest_type || 'fixed',
    total_repayable: totalRepayable,
    total_credit_cost: totalCreditCost,
    total_interest: totalInterest,
    annual_percentage_rate: active.annual_percentage_rate,
    nominal_irr_percent: nominalIrrPercent,
    nominal_irr_formatted: `${nominalIrrPercent}% p.a.`,
    effective_apr_percent: effectiveAprPercent,
    effective_apr_formatted: effectiveAprFormatted,
    printed_apr_percent: printedAprPercent,
    apr_mismatch_warning: aprMismatchWarning,
    apr_mismatch_message: aprMismatchMessage,
    foir: foir,
    broken_period_interest: brokenPeriod,
    amortisation_summary: amortisation,
    total_repayable_formula: `${active.tenure_months} installments (${freq}) × ${formatRupees(active.monthly_emi)} = ${formatRupees(totalRepayable)}`
  };
}

/**
 * 12-Point Deterministic RBI & DPDP 2025 Compliance Firewall
 * Evaluates verified or scanned KFS JSON across RBI/2024-25/18, Digital Lending Directions 2025,
 * RBI/2023-24/53, MFI Directions 2022, and DPDP Rules 2025.
 * @param {Object} [kfs]
 * @param {Object} [options]
 * @returns {Object}
 */
function evaluateRbiComplianceFirewall(kfs, options = {}) {
  const active = kfs || getActiveKFS();
  const summary = calculateLoanSummary(active);
  const foir = calculateFOIR(active, options.monthlyIncomeOverride, options.existingEmisOverride);
  const aprDiff = (summary.printed_apr_percent !== null && summary.effective_apr_percent > 0)
    ? Number((summary.effective_apr_percent - summary.printed_apr_percent).toFixed(2))
    : 0;
  const expectedNet = Math.max(0, active.loan_amount - active.processing_fee);
  const netMatches = Math.abs((active.net_disbursed || 0) - expectedNet) <= 1;
  const validityDays = Number(active.kfs_validity_working_days || 0);
  const coolingDays = Number(active.cooling_off_days || 0);
  const annualIncome = (foir.declared_monthly_income || 0) * 12;
  const gro = active.grievance_redressal_officer || {};

  const checks = [
    {
      id: 'annex_a_proposal_id',
      rule_code: 'RBI/2024-25/18',
      regulation: 'KFS Circular Apr 15, 2024 (Annex A)',
      title: 'Annex A KFS & Unique Proposal ID',
      status: (active.unique_proposal_id && active.lender_rbi_registration) ? 'PASS' : 'FAIL',
      detail: active.unique_proposal_id
        ? `Proposal ${active.unique_proposal_id} under ${active.lender_rbi_registration || 'RE'}.`
        : 'Missing unique_proposal_id or RBI Registration.'
    },
    {
      id: 'kfs_validity_window',
      rule_code: 'RBI/2024-25/18',
      regulation: 'KFS Circular Apr 15, 2024',
      title: 'KFS Validity Window (>=3 Working Days)',
      status: validityDays >= 3 ? 'PASS' : (validityDays >= 1 ? 'WARNING' : 'FAIL'),
      detail: `Disclosed validity: ${validityDays} working day(s).`
    },
    {
      id: 'irr_apr_mismatch',
      rule_code: 'RBI/2024-25/18',
      regulation: 'KFS Circular Apr 15, 2024',
      title: 'All-Inclusive IRR APR Disclosure Check',
      status: summary.apr_mismatch_warning ? (aprDiff > 5 ? 'FAIL' : 'WARNING') : 'PASS',
      detail: summary.apr_mismatch_warning
        ? `Printed ${active.annual_percentage_rate} vs True IRR ${summary.effective_apr_formatted} (${aprDiff}% gap due to ${formatRupees(active.processing_fee)} fee).`
        : `Printed APR matches IRR (${summary.effective_apr_formatted}).`
    },
    {
      id: 'upfront_fee_net_math',
      rule_code: 'RBI/2024-25/18',
      regulation: 'KFS Circular Apr 15, 2024',
      title: 'Net Disbursed Arithmetic Consistency',
      status: netMatches ? 'PASS' : 'FAIL',
      detail: netMatches
        ? `${formatRupees(active.loan_amount)} - ${formatRupees(active.processing_fee)} = ${formatRupees(active.net_disbursed)} verified.`
        : `Discrepancy: ${formatRupees(active.loan_amount)} - ${formatRupees(active.processing_fee)} != ${formatRupees(active.net_disbursed)}.`
    },
    {
      id: 'cooling_off_window',
      rule_code: 'DOR.CRE.REC.266 §11(2)',
      regulation: 'Digital Lending Master Directions (Nov 28, 2025)',
      title: 'Cooling-Off Exit Window (>=1 Day)',
      status: coolingDays >= 1 ? 'PASS' : 'FAIL',
      detail: coolingDays >= 1
        ? `${coolingDays}-day cooling-off exit allowed with ₹0 penalty (${active.processing_fee_retention_policy || 'proportionate_retained'}).`
        : 'Missing cooling-off lookback window.'
    },
    {
      id: 'mfi_foreclosure_zero',
      rule_code: 'DOR.MCS.REC.281',
      regulation: 'Microfinance Master Directions (Nov 28, 2025)',
      title: 'Zero Prepayment / Foreclosure Penalty',
      status: Number(active.foreclosure_charge || 0) === 0 ? 'PASS' : 'WARNING',
      detail: Number(active.foreclosure_charge || 0) === 0
        ? '₹0 foreclosure fee confirmed.'
        : `Foreclosure charge of ${formatRupees(active.foreclosure_charge)} disclosed (restricted for individual/MFI borrowers).`
    },
    {
      id: 'penal_non_capitalized',
      rule_code: 'RBI/2023-24/53',
      regulation: 'Fair Lending Practice - Penal Charges',
      title: 'Penal Charges Non-Capitalized',
      status: active.penal_charges_capitalized === true ? 'FAIL' : 'PASS',
      detail: active.penal_charges_capitalized === true
        ? 'Non-compliant: penal charges marked as capitalized/compounded.'
        : `${formatRupees(active.late_fee_per_day)}/day penal charge is non-capitalized & uncompounded.`
    },
    {
      id: 'direct_bank_and_cims_dla',
      rule_code: 'DOR.CRE.REC.266',
      regulation: 'Digital Lending Master Directions (Nov 28, 2025)',
      title: 'Direct RE Bank Flow & CIMS DLA Check',
      status: (active.direct_bank_disbursal_verified === true && active.cims_dla_verified === true) ? 'PASS' : 'FAIL',
      detail: (active.direct_bank_disbursal_verified === true && active.cims_dla_verified === true)
        ? `Direct bank flow verified (${active.disbursal_mode || 'IMPS/NEFT'}) & CIMS DLA listed.`
        : 'Direct RE bank disbursal or CIMS DLA disclosure missing/unverified.'
    },
    {
      id: 'foir_50_cap',
      rule_code: 'DOR.MCS.REC.281',
      regulation: 'Microfinance Master Directions (Nov 28, 2025)',
      title: '50% FOIR Debt-Burden Limit',
      status: foir.foir_percent === null
        ? 'WARNING'
        : (foir.exceeds_50_percent ? (foir.foir_percent > 60 ? 'FAIL' : 'WARNING') : 'PASS'),
      detail: foir.foir_percent !== null
        ? `FOIR ${foir.foir_percent}% (${formatRupees(foir.total_monthly_obligations)}/mo on ${formatRupees(foir.declared_monthly_income)} income).`
        : 'Declared monthly income missing for FOIR verification.'
    },
    {
      id: 'mfi_3l_household_income',
      rule_code: 'DOR.MCS.REC.281',
      regulation: 'Microfinance Master Directions (Nov 28, 2025)',
      title: '₹3,00,000 Annual MFI Household Income Cap',
      status: annualIncome <= 0 ? 'WARNING' : (annualIncome <= 300000 ? 'PASS' : 'WARNING'),
      detail: annualIncome > 0
        ? `Declared annual income ${formatRupees(annualIncome)} (${annualIncome <= 300000 ? 'within ₹3L collateral-free MFI cap' : 'exceeds ₹3L MFI microfinance threshold'}).`
        : 'Annual household income not declared.'
    },
    {
      id: 'gro_and_rbios_sla',
      rule_code: 'DOR.CRE.REC.266',
      regulation: 'Digital Lending Master Directions (Nov 28, 2025)',
      title: 'Dedicated GRO & 30-Day RB-IOS SLA',
      status: (gro.name && gro.phone && active.rbios_30_day_sla === true) ? 'PASS' : 'FAIL',
      detail: (gro.name && gro.phone && active.rbios_30_day_sla === true)
        ? `GRO: ${gro.name} (${gro.phone}) with 30-day RB-IOS escalation.`
        : 'Incomplete GRO details or RB-IOS 30-day SLA missing.'
    },
    {
      id: 'recovery_hours_dpdp_consent',
      rule_code: 'DOR.MCS.REC.281 §91(2)',
      regulation: 'MFI 9AM-6PM / General 8AM-7PM & DPDP 2025',
      title: 'Recovery Hours (9AM–6PM MFI) & Revocable Consent',
      status: (active.recovery_hours_compliant === true && active.dpdp_consent_revocable === true) ? 'PASS' : 'FAIL',
      detail: (active.recovery_hours_compliant === true && active.dpdp_consent_revocable === true)
        ? 'MFI recovery hours 9:00 AM–6:00 PM (8 AM–7 PM general); DPDP consent revocable & PII redacted.'
        : 'Recovery timing or DPDP revocable consent disclosure missing/non-compliant.'
    }
  ];

  const passCount = checks.filter(c => c.status === 'PASS').length;
  const warningCount = checks.filter(c => c.status === 'WARNING').length;
  const failCount = checks.filter(c => c.status === 'FAIL').length;

  return {
    loan_id: active.loan_id,
    unique_proposal_id: active.unique_proposal_id || null,
    overall_status: failCount > 0 ? 'FAIL' : (warningCount > 0 ? 'WARNING' : 'PASS'),
    total_checks: checks.length,
    pass_count: passCount,
    warning_count: warningCount,
    fail_count: failCount,
    checks: checks
  };
}

/**
 * Pure-JS UTF-8 + FIPS 180-4 SHA-256 fallback (exact match to crypto.subtle.digest)
 */
function utf8Bytes(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  const encoded = unescape(encodeURIComponent(str));
  const bytes = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i++) bytes[i] = encoded.charCodeAt(i);
  return bytes;
}

function sha256HexSync(str) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
  ];
  const H = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ];
  const msg = utf8Bytes(String(str || ''));
  const bitLen = msg.length * 8;
  const paddedLen = Math.ceil((msg.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(msg);
  padded[msg.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const W = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) W[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = ((W[i - 15] >>> 7) | (W[i - 15] << 25)) ^ ((W[i - 15] >>> 18) | (W[i - 15] << 14)) ^ (W[i - 15] >>> 3);
      const s1 = ((W[i - 2] >>> 17) | (W[i - 2] << 15)) ^ ((W[i - 2] >>> 19) | (W[i - 2] << 13)) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ ((~e) & g);
      const temp1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  return H.map(v => v.toString(16).padStart(8, '0')).join('');
}

function canonicalRecordPayload(rec) {
  return JSON.stringify({
    session_id: rec.session_id || '',
    kfs_hash: rec.kfs_hash || (rec.terms_covered ? JSON.stringify(rec.terms_covered) : ''),
    terms_covered: rec.terms_covered || {},
    qaInteractions: Array.isArray(rec.user_transcript) ? rec.user_transcript : (rec.qaInteractions || []),
    scenario_evaluation: rec.scenario_evaluation || {},
    anti_coercion_check: rec.anti_coercion_check || {},
    human_agent_needed: Boolean(rec.human_agent_needed),
    disbursal_status: rec.disbursal_status || '',
    consent_timestamp: rec.consent_timestamp || null
  });
}

async function computeRecordChecksumAsync(rec) {
  const canonical = canonicalRecordPayload(rec);
  const webCrypto = (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle)
    ? globalThis.crypto
    : null;
  if (webCrypto) {
    const buf = await webCrypto.subtle.digest('SHA-256', utf8Bytes(canonical));
    const hex = Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    return `sha256-${hex}`;
  }
  return `sha256-${sha256HexSync(canonical)}`;
}

function computeRecordChecksumSync(rec) {
  return `sha256-${sha256HexSync(canonicalRecordPayload(rec))}`;
}

// Export for browser globals and Node.js CommonJS
if (typeof window !== 'undefined') {
  window.RBI_REGULATORY_BASELINES = RBI_REGULATORY_BASELINES;
  window.LENDER_KFS_DATA = LENDER_KFS_DATA;
  window.SAMPLE_KFS_PROFILES = SAMPLE_KFS_PROFILES;
  window.normalizeKFS = normalizeKFS;
  window.getActiveKFS = getActiveKFS;
  window.setActiveKFS = setActiveKFS;
  window.formatRupees = formatRupees;
  window.calculateEffectiveAPR = calculateEffectiveAPR;
  window.calculateFOIR = calculateFOIR;
  window.calculateLateFee = calculateLateFee;
  window.calculateCoolingOffPayoff = calculateCoolingOffPayoff;
  window.calculateBrokenPeriodInterest = calculateBrokenPeriodInterest;
  window.generateAmortisationSummary = generateAmortisationSummary;
  window.calculateLoanSummary = calculateLoanSummary;
  window.evaluateRbiComplianceFirewall = evaluateRbiComplianceFirewall;
  window.computeKfsIntegrityHash = computeKfsIntegrityHash;
  window.canonicalRecordPayload = canonicalRecordPayload;
  window.computeRecordChecksumAsync = computeRecordChecksumAsync;
  window.computeRecordChecksumSync = computeRecordChecksumSync;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    RBI_REGULATORY_BASELINES,
    LENDER_KFS_DATA,
    SAMPLE_KFS_PROFILES,
    normalizeKFS,
    getActiveKFS,
    setActiveKFS,
    formatRupees,
    calculateEffectiveAPR,
    calculateFOIR,
    calculateLateFee,
    calculateCoolingOffPayoff,
    calculateBrokenPeriodInterest,
    generateAmortisationSummary,
    calculateLoanSummary,
    evaluateRbiComplianceFirewall,
    computeKfsIntegrityHash,
    sha256HexSync,
    canonicalRecordPayload,
    computeRecordChecksumAsync,
    computeRecordChecksumSync
  };
}
