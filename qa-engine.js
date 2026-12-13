/**
 * KFS Vaani - Deterministic Rule-Based Intent & Keyword Matching Engine
 * Strict Rule: No LLM in Q&A. Zero hallucination.
 * Operates purely on deterministic regex, keyword dictionaries, and exact lender data.
 * All Malayalam and Tamil spoken responses preserve words for default Radhika Nair numbers
 * while keeping visual card digits accurate.
 * Supports both Browser (window.QAEngine) and Node.js (module.exports).
 */

(function(root) {
  'use strict';

  const kfsLib = (typeof require === 'function' && typeof window === 'undefined')
    ? require('./kfs-data.js')
    : root;

  function resolveKfs(kfsOverride) {
    if (kfsOverride && typeof kfsOverride === 'object') return kfsOverride;
    if (typeof kfsLib.getActiveKFS === 'function') return kfsLib.getActiveKFS();
    return kfsLib.LENDER_KFS_DATA;
  }

  function fmtRupees(amount) {
    if (typeof kfsLib.formatRupees === 'function') return kfsLib.formatRupees(amount);
    return '₹' + Number(amount || 0).toLocaleString('en-IN');
  }

  function calcLateFee(days, kfs) {
    if (typeof kfsLib.calculateLateFee === 'function') return kfsLib.calculateLateFee(days, kfs);
    const safeDays = Math.max(0, parseInt(days, 10) || 0);
    const rate = (kfs && kfs.late_fee_per_day) || 150;
    const total = safeDays * rate;
    return {
      days: safeDays,
      ratePerDay: rate,
      totalLateFee: total,
      formula: `${safeDays} days × ${fmtRupees(rate)} = ${fmtRupees(total)}`
    };
  }

  function calcSummary(kfs) {
    if (typeof kfsLib.calculateLoanSummary === 'function') return kfsLib.calculateLoanSummary(kfs);
    const totalRepayable = kfs.monthly_emi * kfs.tenure_months;
    return {
      total_repayable: totalRepayable,
      total_credit_cost: totalRepayable - kfs.net_disbursed,
      total_interest: totalRepayable - kfs.loan_amount,
      effective_apr_percent: 30.78,
      effective_apr_formatted: '30.78% p.a.',
      apr_mismatch_warning: false,
      total_repayable_formula: `${kfs.tenure_months} months × ${fmtRupees(kfs.monthly_emi)} = ${fmtRupees(totalRepayable)}`
    };
  }

  function calcCoolingOff(daysHeld, kfs) {
    if (typeof kfsLib.calculateCoolingOffPayoff === 'function') {
      return kfsLib.calculateCoolingOffPayoff(daysHeld, kfs);
    }
    const safeDays = Math.max(0, parseInt(daysHeld, 10) || 0);
    const effApr = typeof kfsLib.calculateEffectiveAPR === 'function'
      ? kfsLib.calculateEffectiveAPR(kfs.net_disbursed, kfs.monthly_emi, kfs.tenure_months)
      : 30.78;
    const interest = Math.round(kfs.net_disbursed * (effApr / 100) * (safeDays / 365));
    return {
      daysHeld: safeDays,
      coolingOffWindowDays: kfs.cooling_off_days,
      withinCoolingOff: safeDays <= kfs.cooling_off_days,
      disbursedPrincipal: kfs.net_disbursed,
      effectiveAprPercent: effApr,
      proportionateInterest: interest,
      penalty: 0,
      totalPayoff: kfs.net_disbursed + interest,
      formula: `${fmtRupees(kfs.net_disbursed)} + (${fmtRupees(kfs.net_disbursed)} × ${effApr}% × ${safeDays}/365 = ${fmtRupees(interest)}) + ₹0 penalty = ${fmtRupees(kfs.net_disbursed + interest)}`
    };
  }

  function calcFoir(kfs) {
    if (typeof kfsLib.calculateFOIR === 'function') {
      return kfsLib.calculateFOIR(kfs);
    }
    const income = Number(kfs.declared_monthly_income || 15000);
    const existing = Number(kfs.existing_monthly_emis || 0);
    const total = existing + kfs.monthly_emi;
    const pct = income > 0 ? Number(((total / income) * 100).toFixed(2)) : null;
    return {
      declared_monthly_income: income,
      existing_monthly_emis: existing,
      new_loan_emi: kfs.monthly_emi,
      total_monthly_obligations: total,
      foir_percent: pct,
      rbi_foir_cap_percent: 50,
      exceeds_50_percent: pct !== null && pct > 50,
      alert_message: pct !== null && pct > 50
        ? `50% FOIR Debt-Burden Alert: ${fmtRupees(total)}/mo equals ${pct}% of ${fmtRupees(income)} income.`
        : null
    };
  }

  // Malayalam day words mapping (preserved exact entries + extended)
  const ML_DAY_WORDS = {
    1: "ഒരു",
    2: "രണ്ട്",
    3: "മൂന്ന്",
    4: "നാല്",
    5: "അഞ്ച്",
    6: "ആറ്",
    7: "ഏഴ്",
    8: "എട്ട്",
    9: "ഒമ്പത്",
    10: "പത്ത്",
    14: "പതിനാല്",
    15: "പതിനഞ്ച്",
    20: "ഇരുപത്",
    30: "മുപ്പത്"
  };

  // Malayalam rupee amount words mapping for common late fees (preserved)
  const ML_FEE_WORDS = {
    150: "നൂറ്റമ്പത് രൂപ",
    300: "മുന്നൂറ് രൂപ",
    450: "നാനൂറ്റമ്പത് രൂപ",
    600: "അറുന്നൂറ് രൂപ",
    750: "എഴുന്നൂറ്റമ്പത് രൂപ",
    900: "തൊള്ളായിരം രൂപ",
    1050: "ആയിരത്തി അൻപത് രൂപ",
    1200: "ആയിരത്തി ഇരുനൂറ് രൂപ",
    1350: "ആയിരത്തി മുന്നൂറ്റമ്പത് രൂപ",
    1500: "ആയിരത്തി അഞ്ഞൂറ് രൂപ"
  };

  // Tamil day words mapping (preserved exact entries + extended)
  const TA_DAY_WORDS = {
    1: "ஒரு",
    2: "இரண்டு",
    3: "மூன்று",
    4: "நான்கு",
    5: "ஐந்து",
    6: "ஆறு",
    7: "ஏழு",
    8: "எட்டு",
    9: "ஒன்பது",
    10: "பத்து",
    14: "பதினான்கு",
    15: "பதினைந்து",
    20: "இருபது",
    30: "முப்பது"
  };

  // Tamil rupee amount words mapping for common late fees (preserved)
  const TA_FEE_WORDS = {
    150: "நூற்று ஐம்பது ரூபாய்",
    300: "முன்னூறு ரூபாய்",
    450: "நானூற்று ஐம்பது ரூபாய்",
    600: "அறுநூறு ரூபாய்",
    750: "எழுநூற்று ஐம்பது ரூபாய்",
    900: "தொள்ளாயிரம் ரூபாய்",
    1050: "ஆயிரத்து ஐம்பது ரூபாய்",
    1200: "ஆயிரத்து இருநூறு ரூபாய்",
    1350: "ஆயிரத்து முன்னூற்று ஐம்பது ரூபாய்",
    1500: "ஆயிரத்து ஐந்நூறு ரூபாய்"
  };

  // Vernacular & Romanized word-number dictionaries (ordered for safe matching)
  const UNICODE_NUMBER_PHRASES = [
    // Malayalam multi-word & single words (longest first)
    ["രണ്ടാഴ്ച", 14], ["ഒരാഴ്ച", 7], ["ഒരു മാസം", 30], ["രണ്ടു മാസം", 60], ["രണ്ട് മാസം", 60],
    ["പതിനഞ്ച്", 15], ["പതിനാല്", 14], ["പതിമൂന്ന്", 13], ["പന്ത്രണ്ട്", 12], ["പതിനൊന്ന്", 11],
    ["ഇരുപത്", 20], ["മുപ്പത്", 30],
    ["ഒൻപത്", 9], ["ഒമ്പത്", 9], ["ഒമ്പതു", 9],
    ["അഞ്ച്", 5], ["അഞ്ചു", 5], ["മൂന്ന്", 3], ["മൂന്നു", 3],
    ["രണ്ട്", 2], ["രണ്ടു", 2], ["നാല്", 4], ["നാലു", 4],
    ["ഏഴ്", 7], ["ഏഴു", 7], ["എട്ട്", 8], ["എട്ടു", 8],
    ["ആറ്", 6], ["ആറു", 6], ["പത്ത്", 10], ["പത്തു", 10],
    ["ഒന്ന്", 1], ["ഒരു", 1],

    // Hindi multi-word & single words
    ["दो हफ्ते", 14], ["दो सप्ताह", 14], ["एक हफ्ता", 7], ["एक सप्ताह", 7], ["एक महीना", 30],
    ["पंद्रह", 15], ["चौदह", 14], ["तेरह", 13], ["बारह", 12], ["ग्यारह", 11],
    ["बीस", 20], ["तीस", 30], ["चालीस", 40], ["पचास", 50],
    ["पांच", 5], ["पाँच", 5], ["तीन", 3], ["चार", 4], ["छह", 6], ["छः", 6],
    ["सात", 7], ["आठ", 8], ["नौ", 9], ["दस", 10], ["दो", 2], ["एक", 1],

    // Tamil multi-word & single words
    ["இரண்டு வாரம்", 14], ["ஒரு வாரம்", 7], ["ஒரு மாதம்", 30],
    ["பதினைந்து", 15], ["பதினான்கு", 14], ["பதிமூன்று", 13], ["பன்னிரண்டு", 12], ["பதினொன்று", 11],
    ["இருபது", 20], ["முப்பது", 30],
    ["ஒன்பது", 9], ["நான்கு", 4], ["நாலு", 4], ["இரண்டு", 2], ["ரெண்டு", 2],
    ["மூன்று", 3], ["மூணு", 3], ["ஐந்து", 5], ["அஞ்சு", 5],
    ["ஆறு", 6], ["ஏழு", 7], ["எட்டு", 8], ["பத்து", 10], ["ஒன்று", 1], ["ஒரு", 1]
  ];

  // Romanized Manglish, Hinglish, Tanglish number words (matched with ASCII word boundaries!)
  const ROMANIZED_NUMBER_WORDS = {
    // Duration phrases handled before single words
    "oraazhcha": 7, "randaazhcha": 14, "oru vaaram": 7, "ek hafta": 7, "do hafte": 14,
    // Manglish
    "onnu": 1, "randu": 2, "rand": 2, "moonnu": 3, "naalu": 4, "anchu": 5, "aaru": 6,
    "ezhu": 7, "ettu": 8, "onpathu": 9, "pathu": 10, "pathinanchu": 15, "irupathu": 20, "muppathu": 30,
    // Hinglish
    "ek": 1, "do": 2, "teen": 3, "chaar": 4, "char": 4, "paanch": 5, "panch": 5,
    "chhe": 6, "cheh": 6, "saat": 7, "aath": 8, "nau": 9, "das": 10,
    "gyarah": 11, "barah": 12, "pandrah": 15, "bees": 20, "tees": 30,
    // Tanglish
    "rendu": 2, "irandu": 2, "moonu": 3, "moonru": 3, "naanku": 4, "anju": 5, "ainthu": 5,
    "onbathu": 9, "pathinainthu": 15
  };

  // English number words (matched strictly with word boundaries)
  const EN_UNITS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5,
    "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15,
    "sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19
  };

  const EN_TENS = {
    "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50,
    "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90
  };

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function hasAsciiWord(lowerText, word) {
    const pattern = new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(word)}(?:$|[^a-z0-9_])`, 'i');
    return pattern.test(lowerText);
  }

  function matchKeyword(lowerText, kw) {
    // Use strict boundary checking for ASCII keywords (e.g., "miss", "din", "apr", "late")
    if (/^[a-z0-9\s'/-]+$/i.test(kw)) {
      const pattern = new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(kw)}(?:$|[^a-z0-9_])`, 'i');
      return pattern.test(lowerText);
    }
    return lowerText.includes(kw.toLowerCase());
  }

  function matchPrefixStem(lowerText, stem) {
    if (/^[a-z0-9]+$/i.test(stem)) {
      const pattern = new RegExp(`(?:^|[^a-z0-9_])${escapeRegex(stem)}`, 'i');
      return pattern.test(lowerText);
    }
    return lowerText.includes(stem.toLowerCase());
  }

  /**
   * Parse English number phrases from 1 to 365 using strict word boundaries.
   * Requires a day/period context (day word, preposition like for/by/after, or short reply)
   * and explicitly rejects non-day nouns ("one EMI", "one loan", "ten rupees").
   */
  function parseEnglishNumberWords(lowerText) {
    // Duration idioms first
    if (/(?:^|[^a-z])(?:a|one)\s+weeks?(?:$|[^a-z])/i.test(lowerText)) return 7;
    if (/(?:^|[^a-z])two\s+weeks(?:$|[^a-z])/i.test(lowerText)) return 14;
    if (/(?:^|[^a-z])three\s+weeks(?:$|[^a-z])/i.test(lowerText)) return 21;
    if (/(?:^|[^a-z])four\s+weeks(?:$|[^a-z])/i.test(lowerText)) return 28;
    if (/(?:^|[^a-z])(?:a|one)\s+months?(?:$|[^a-z])/i.test(lowerText)) return 30;
    if (/(?:^|[^a-z])two\s+months(?:$|[^a-z])/i.test(lowerText)) return 60;
    if (/(?:^|[^a-z])three\s+months(?:$|[^a-z])/i.test(lowerText)) return 90;

    // Tokenize words cleanly on non-alphanumeric boundaries
    const tokens = lowerText.replace(/-/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);
    const NON_DAY_UNITS = new Set([
      'emi', 'emis', 'installment', 'installments', 'instalment', 'instalments',
      'payment', 'payments', 'loan', 'loans', 'rupee', 'rupees', 'rs', 'inr',
      'percent', 'percentage', 'person', 'people', 'bank', 'account', 'question',
      'time', 'times', 'month', 'months'
    ]);
    const DAY_UNITS = new Set(['day', 'days', 'din', 'divasam', 'naal', 'naatkal', 'week', 'weeks']);
    const LEAD_PREPOSITIONS = new Set(['for', 'by', 'after', 'late', 'delay', 'delayed', 'overdue']);
    let best = null;

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (EN_UNITS[tok] > 0 || EN_TENS[tok] || tok === 'hundred' || ((tok === 'a' || tok === 'one') && tokens[i + 1] === 'hundred')) {
        let total = 0;
        let current = 0;
        let j = i;
        let matchedAny = false;

        while (j < tokens.length) {
          const w = tokens[j];
          if (w === 'and' && matchedAny) {
            j++;
            continue;
          }
          if (w === 'a' && tokens[j + 1] === 'hundred') {
            current += 1;
            matchedAny = true;
            j++;
            continue;
          }
          if (EN_UNITS[w] !== undefined && EN_UNITS[w] > 0) {
            current += EN_UNITS[w];
            matchedAny = true;
            j++;
          } else if (EN_TENS[w] !== undefined) {
            current += EN_TENS[w];
            matchedAny = true;
            j++;
          } else if (w === 'hundred' && matchedAny) {
            current = (current || 1) * 100;
            total += current;
            current = 0;
            j++;
          } else {
            break;
          }
        }

        const val = total + current;
        if (matchedAny && val >= 1 && val <= 365) {
          const nextTok = tokens[j] || '';
          const nextNextTok = tokens[j + 1] || '';
          const prevTok = tokens[i - 1] || '';
          // Reject "one EMI", "two installments", "five rupees", etc.
          if (NON_DAY_UNITS.has(nextTok) || (nextTok === 'late' && NON_DAY_UNITS.has(nextNextTok))) {
            i = Math.max(i, j - 1);
            continue;
          }
          const hasDayUnit = DAY_UNITS.has(nextTok) || DAY_UNITS.has(prevTok) || DAY_UNITS.has(nextNextTok);
          const hasLeadPrep = LEAD_PREPOSITIONS.has(prevTok);
          const isShortStandaloneReply = tokens.length <= 2 && tokens[0] === tokens[i];
          if (hasDayUnit || hasLeadPrep || isShortStandaloneReply) {
            best = val;
            break;
          }
        }
      }
    }

    return best;
  }

  /**
   * Extract number of late days from input text (1 to 365).
   * STRICT RULE: Returns null (NEVER guesses 3) when no valid day count is present.
   */
  function extractDays(text) {
    if (!text || typeof text !== 'string') return null;
    const trimmed = text.trim();
    if (!trimmed) return null;

    const lower = trimmed.toLowerCase();

    // 1. Digit-based duration shortcuts like "2 weeks" or "1 month"
    const weekDigitMatch = lower.match(/\b(\d+)\s+weeks?\b/i);
    if (weekDigitMatch) {
      const weeks = parseInt(weekDigitMatch[1], 10);
      if (weeks >= 1 && weeks <= 52) return weeks * 7;
    }
    const monthDigitMatch = lower.match(/\b(\d+)\s+months?\b/i);
    if (monthDigitMatch) {
      const months = parseInt(monthDigitMatch[1], 10);
      if (months >= 1 && months <= 12) return months * 30;
    }

    // 2. Explicit digits (1 to 365). Skip non-day quantities like "1 EMI" or calendar ordinals "10th"
    const digitMatches = trimmed.match(/\b\d+\b/g);
    if (digitMatches) {
      let searchFrom = 0;
      for (const rawNum of digitMatches) {
        const idx = trimmed.indexOf(rawNum, searchFrom);
        searchFrom = idx + rawNum.length;
        const afterText = trimmed.slice(idx + rawNum.length).trimStart().toLowerCase();
        if (/^(emi|emis|installment|installments|instalment|instalments|payment|payments|loan|loans|rupee|rupees|rs\.?|inr|%)\b/i.test(afterText)) {
          continue;
        }
        const afterImmediate = trimmed.slice(idx + rawNum.length, idx + rawNum.length + 3).toLowerCase();
        // Skip calendar ordinals like "5th" or "10th" when not paired with day words
        if (/^(st|nd|rd|th)\b/.test(afterImmediate) && !/\b(day|days|din|divasam|naal)\b/i.test(lower)) {
          continue;
        }
        const val = parseInt(rawNum, 10);
        if (val >= 1 && val <= 365) return val;
      }
    }

    // 3. English word-number parser with strict word boundaries & day/preposition guard
    const enDays = parseEnglishNumberWords(lower);
    if (enDays !== null) return enDays;

    // 4. Unicode Malayalam / Hindi / Tamil number phrases (longest first)
    // Skip "ഒരു തവണ/EMI" or "एक किस्त/EMI" or "ஒரு தவணை/EMI"
    for (const [phrase, val] of UNICODE_NUMBER_PHRASES) {
      const idx = lower.indexOf(phrase);
      if (idx !== -1) {
        const afterPhrase = lower.slice(idx + phrase.length).trim();
        if (/^(emi|ഇ\.?\s*എം\.?\s*ഐ|തവണ|വായ്പ|किस्त|ईएमआई|लोन|தவணை|கடன்|இஎம்ஐ)/i.test(afterPhrase)) {
          continue;
        }
        return val;
      }
    }

    // 5. Romanized Manglish / Hinglish / Tanglish words (strict word boundaries!)
    const romanizedEntries = Object.entries(ROMANIZED_NUMBER_WORDS)
      .sort((a, b) => b[0].length - a[0].length);
    for (const [word, val] of romanizedEntries) {
      if (hasAsciiWord(lower, word)) {
        const matchRe = new RegExp(`(?:^|[^a-z0-9])${word}\\s+(emi|kist|thavana|loan)`, 'i');
        if (matchRe.test(lower)) continue;
        return val;
      }
    }

    return null;
  }

  const VERNACULAR_AMOUNT_PHRASES = [
    // 47,000
    ["നാല്പത്തിയേഴായിരം", 47000], ["നാൽപ്പത്തിയേഴായിരം", 47000], ["നാൽപത്തിയേഴായിരം", 47000],
    ["nalpathiyezhayiram", 47000], ["naalpathiyezhayiram", 47000],
    ["सैंतालीस हजार", 47000], ["सैंतालीस हज़ार", 47000], ["saintalis hazar", 47000], ["sentalis hajar", 47000],
    ["நாற்பத்தேழாயிரம்", 47000], ["நாற்பத்தி ஏழாயிரம்", 47000], ["naarpazhathezhayiram", 47000],
    // 50,000
    ["അൻപതിനായിരം", 50000], ["അമ്പതിനായിരം", 50000], ["anpathinayiram", 50000],
    ["पचास हजार", 50000], ["पचास हज़ार", 50000], ["pachas hazar", 50000],
    ["ஐம்பதாயிரம்", 50000], ["aimbathayiram", 50000],
    // 4,600
    ["നാലായിരത്തി അറുന്നൂറ്", 4600], ["നാലായിരത്തി അറുനൂറ്", 4600], ["നാലായിരത്തറുനൂറ്", 4600],
    ["nalaayirathi arunooru", 4600], ["naalaayirathi arunooru", 4600],
    ["चार हजार छह सौ", 4600], ["चार हज़ार छह सौ", 4600], ["छियालीस सौ", 4600], ["chaar hazar chhe sau", 4600],
    ["நான்காயிரத்து அறுநூறு", 4600], ["நாலாயிரத்து அறுநூறு", 4600], ["nangayirathu arunooru", 4600],
    // 44,000
    ["നാൽപ്പത്തിനാലായിരം", 44000], ["നാല്പത്തിനാലായിരം", 44000],
    ["चवालीस हजार", 44000], ["நாற்பத்தி நாலாயிரம்", 44000],
    // 24,000 / 25,000 / 2,300 / 96,000 / 6,400 / 1,00,000
    ["ഇരുപത്തിനാലായിരം", 24000], ["ഇരുപത്തയ്യായിരം", 25000], ["രണ്ടായിരത്തി മുന്നൂറ്", 2300],
    ["തൊണ്ണൂറ്റാറായിരം", 96000], ["ആറായിരത്തി നാനൂറ്", 6400], ["ഒരു ലക്ഷം", 100000],
    ["चौबीस हजार", 24000], ["पच्चीस हजार", 25000], ["दो हजार तीन सौ", 2300],
    ["छियानवे हजार", 96000], ["छह हजार चार सौ", 6400], ["एक लाख", 100000],
    ["இருபத்தி நான்காயிரம்", 24000], ["இருபத்தைந்தாயிரம்", 25000], ["இரண்டாயிரத்து முன்னூறு", 2300],
    ["தொண்ணூற்றாறாயிரம்", 96000], ["ஆறாயிரத்து நானூறு", 6400], ["ஒரு லட்சம்", 100000],
    // 3,000 / 750 / 450 / 300 / 250 / 150 / 100
    ["മൂവായിരം", 3000], ["तीन हजार", 3000], ["மூவாயிரம்", 3000],
    ["എഴുന്നൂറ്റമ്പത്", 750], ["सात सौ पचास", 750], ["எழுநூற்று ஐம்பது", 750],
    ["നാനൂറ്റമ്പത്", 450], ["നാനൂറ്റി അൻപത്", 450], ["നാനൂറ്റി അമ്പത്", 450],
    ["चार सौ पचास", 450], ["साढ़े चार सौ", 450],
    ["நானூற்று ஐம்பது", 450], ["நானூற்றி ஐம்பது", 450],
    ["മുന്നൂറ്", 300], ["तीन सौ", 300], ["முன்னூறு", 300],
    ["ഇരുന്നൂറ്റമ്പത്", 250], ["दो सौ पचास", 250], ["இருநூற்று ஐம்பது", 250],
    ["നൂറ്റമ്പത്", 150], ["നൂറ്റി അൻപത്", 150], ["നൂറ്റി അമ്പത്", 150], ["nootambathu", 150],
    ["एक सौ पचास", 150], ["डेढ़ सौ", 150], ["ek sau pachas", 150], ["dedh sau", 150],
    ["நூற்று ஐம்பது", 150], ["nootru aimbathu", 150],
    ["നൂറ്", 100], ["एक सौ", 100], ["நூறு", 100],
    ["സെവൻറി ഫോർ", 74]
  ].sort((a, b) => b[0].length - a[0].length);

  /**
   * Extract all spoken/typed rupee amounts from a single or multi-fact sentence deterministically.
   * Scans longest vernacular phrases first (masking consumed text) so e.g. 450 does not double-match 150.
   * @param {string} text
   * @returns {number[]}
   */
  function extractAllSpokenAmounts(text) {
    if (!text || typeof text !== 'string') return [];
    let working = text.toLowerCase().replace(/[₹]/g, ' ').replace(/\brs\.?\b/g, ' ');
    const found = new Set();

    // 1. Decimal/integer 'k' suffix (e.g. "47k", "4.6k")
    working = working.replace(/\b(\d+(?:\.\d+)?)\s*k\b/gi, (_, numStr) => {
      const val = Math.round(parseFloat(numStr) * 1000);
      if (Number.isFinite(val) && val > 0) found.add(val);
      return ' ';
    });

    // 2. Digit numbers with commas (e.g. "47,000", "4,600", "150")
    working = working.replace(/\b\d[\d,]*(?:\.\d+)?\b/g, (tok) => {
      const val = Math.round(parseFloat(tok.replace(/,/g, '')));
      if (Number.isFinite(val) && val > 0) found.add(val);
      return ' ';
    });

    // 3. Vernacular phrases longest-first, masking each match so substrings cannot double-fire
    for (const [phrase, amount] of VERNACULAR_AMOUNT_PHRASES) {
      let idx = working.indexOf(phrase);
      while (idx !== -1) {
        found.add(amount);
        working = working.slice(0, idx) + ' ' + working.slice(idx + phrase.length);
        idx = working.indexOf(phrase);
      }
    }

    // 4. Segmented English multi-word numbers (each phrase flushed cleanly on boundary non-number words)
    const cleanEn = working.replace(/rupees?|per day|daily|monthly|late fee|penalty/gi, ' | ');
    const tokens = cleanEn.split(/([^a-z0-9]+)/).filter(t => t && t.trim());
    const EN_SCALES = { "hundred": 100, "thousand": 1000, "lakh": 100000, "lakhs": 100000 };
    let total = 0;
    let current = 0;
    let sawWordNum = false;

    function flushEnSpan() {
      const val = total + current;
      if (sawWordNum && val > 0) found.add(val);
      total = 0;
      current = 0;
      sawWordNum = false;
    }

    for (const rawTok of tokens) {
      const w = rawTok.trim().toLowerCase();
      if (!w) continue;
      if (w === 'and' && sawWordNum) continue;
      if (/^[a-z]+$/.test(w)) {
        if (EN_UNITS[w] !== undefined) {
          current += EN_UNITS[w];
          sawWordNum = true;
        } else if (EN_TENS[w] !== undefined) {
          current += EN_TENS[w];
          sawWordNum = true;
        } else if (EN_SCALES[w]) {
          total += (current || 1) * EN_SCALES[w];
          current = 0;
          sawWordNum = true;
        } else {
          flushEnSpan();
        }
      } else {
        flushEnSpan();
      }
    }
    flushEnSpan();

    return Array.from(found);
  }

  /**
   * Parse a single spoken rupee amount for Screen 4 single-question teach-back (deterministic).
   * Handles multi-number explanations like "3 days times 150 is 450" -> 450 (not 3).
   * @param {string} text
   * @param {number|null} [expectedAmount]
   * @returns {number|null}
   */
  function parseSpokenAmount(text, expectedAmount = null) {
    const all = extractAllSpokenAmounts(text);
    if (all.length === 0) return null;
    if (expectedAmount !== null && expectedAmount !== undefined) {
      const expectedNum = Number(expectedAmount);
      if (Number.isFinite(expectedNum) && all.includes(expectedNum)) {
        return expectedNum;
      }
    }
    const raw = String(text || '');
    const resultMatches = raw.match(/(?:is|=|equals?|total(?:s|ing)?|pay|answer|₹|rs\.?|rupees?)\s*[:-]?\s*(\d[\d,]*)/gi);
    if (resultMatches && resultMatches.length > 0) {
      const lastClause = resultMatches[resultMatches.length - 1];
      const numMatch = lastClause.match(/(\d[\d,]*)/);
      if (numMatch) {
        const parsed = parseInt(numMatch[1].replace(/,/g, ''), 10);
        if (Number.isFinite(parsed) && all.includes(parsed)) return parsed;
      }
    }
    const currencyMatches = raw.match(/(\d[\d,]*)\s*(?:rupees?|rs\.?|രൂപ|रुपये|रुपए|ரூபாய்)/gi);
    if (currencyMatches && currencyMatches.length > 0) {
      const lastClause = currencyMatches[currencyMatches.length - 1];
      const numMatch = lastClause.match(/(\d[\d,]*)/);
      if (numMatch) {
        const parsed = parseInt(numMatch[1].replace(/,/g, ''), 10);
        if (Number.isFinite(parsed) && all.includes(parsed)) return parsed;
      }
    }
    return all.length > 1 ? Math.max(...all) : all[0];
  }

  /**
   * Open-Ended 1-Sentence Spoken Teach-Back Evaluator
   * Evaluates 3 core KFS facts in a single free-form utterance:
   * net_disbursed (e.g. 47000), monthly_emi (4600), late_fee_per_day (150).
   * Re-explains ONLY missed facts with zero false passes.
   */
  function parseTeachBackSummary(text, kfsOverride = null, langCode = "en") {
    const shortLang = String(langCode || 'en').split('-')[0].toLowerCase();
    const kfs = resolveKfs(kfsOverride);
    const raw = String(text || '').trim();
    const amounts = extractAllSpokenAmounts(raw);
    const amountSet = new Set(amounts);

    const netPassed = amountSet.has(kfs.net_disbursed);
    const emiPassed = amountSet.has(kfs.monthly_emi);
    const latePassed = amountSet.has(kfs.late_fee_per_day);

    const checks = {
      net_disbursed: {
        key: 'net_disbursed',
        label: 'Net Cash in Bank',
        expected: kfs.net_disbursed,
        formattedExpected: fmtRupees(kfs.net_disbursed),
        passed: netPassed
      },
      monthly_emi: {
        key: 'monthly_emi',
        label: 'Monthly EMI',
        expected: kfs.monthly_emi,
        formattedExpected: fmtRupees(kfs.monthly_emi),
        passed: emiPassed
      },
      late_fee_per_day: {
        key: 'late_fee_per_day',
        label: 'Daily Late Fee',
        expected: kfs.late_fee_per_day,
        formattedExpected: `${fmtRupees(kfs.late_fee_per_day)}/day`,
        passed: latePassed
      }
    };

    const missedFacts = ['net_disbursed', 'monthly_emi', 'late_fee_per_day'].filter(k => !checks[k].passed);
    const matchedCount = 3 - missedFacts.length;
    const allPassed = missedFacts.length === 0;

    const missedExplanations = missedFacts.map(key => {
      if (key === 'net_disbursed') {
        if (shortLang === 'ml') return `ബാങ്കിൽ എത്തുന്ന തുക ${fmtRupees(kfs.net_disbursed)} ആണ്.`;
        if (shortLang === 'hi') return `खाते में आने वाली शुद्ध राशि ${fmtRupees(kfs.net_disbursed)} है।`;
        if (shortLang === 'ta') return `வங்கியில் வரும் நிகரத் தொகை ${fmtRupees(kfs.net_disbursed)} ஆகும்.`;
        return `Actual cash reaching your bank today is ${fmtRupees(kfs.net_disbursed)} (after ${fmtRupees(kfs.processing_fee)} fee).`;
      }
      if (key === 'monthly_emi') {
        if (shortLang === 'ml') return `പ്രതിമാസ തവണ ${fmtRupees(kfs.monthly_emi)} ആണ്.`;
        if (shortLang === 'hi') return `मासिक किस्त ${fmtRupees(kfs.monthly_emi)} है।`;
        if (shortLang === 'ta') return `மாதத் தவணை ${fmtRupees(kfs.monthly_emi)} ஆகும்.`;
        return `Monthly EMI is ${fmtRupees(kfs.monthly_emi)} for ${kfs.tenure_months} months.`;
      }
      if (shortLang === 'ml') return `വൈകിയാൽ പിഴ ദിവസേന ${fmtRupees(kfs.late_fee_per_day)} ആണ്.`;
      if (shortLang === 'hi') return `देरी होने पर विलंब शुल्क ${fmtRupees(kfs.late_fee_per_day)} प्रति दिन है।`;
      if (shortLang === 'ta') return `தாமத அபராதம் நாள் ஒன்றுக்கு ${fmtRupees(kfs.late_fee_per_day)} ஆகும்.`;
      return `Late fee penalty is ${fmtRupees(kfs.late_fee_per_day)} per day (non-capitalized).`;
    });

    let feedbackText;
    if (allPassed) {
      if (shortLang === 'ml') {
        feedbackText = `3 പ്രധാന KFS വിവരങ്ങളും ശരിയായി സ്ഥിരീകരിച്ചു (${fmtRupees(kfs.net_disbursed)} ബാങ്കിൽ, ${fmtRupees(kfs.monthly_emi)} EMI, ${fmtRupees(kfs.late_fee_per_day)}/ദിവസം പിഴ).`;
      } else if (shortLang === 'hi') {
        feedbackText = `तीनों मुख्य KFS तथ्य सत्यापित हो गए (${fmtRupees(kfs.net_disbursed)} बैंक में, ${fmtRupees(kfs.monthly_emi)} EMI, ${fmtRupees(kfs.late_fee_per_day)}/दिन विलंब शुल्क)।`;
      } else if (shortLang === 'ta') {
        feedbackText = `3 முக்கிய KFS விவரங்களும் உறுதிப்படுத்தப்பட்டன (${fmtRupees(kfs.net_disbursed)} வங்கி வரவு, ${fmtRupees(kfs.monthly_emi)} EMI, ${fmtRupees(kfs.late_fee_per_day)}/நாள் அபராதம்).`;
      } else {
        feedbackText = `All 3 core KFS facts confirmed (${fmtRupees(kfs.net_disbursed)} net, ${fmtRupees(kfs.monthly_emi)} EMI, ${fmtRupees(kfs.late_fee_per_day)}/day late fee).`;
      }
    } else {
      if (shortLang === 'ml') {
        feedbackText = `വിട്ടുപോയ വിവരങ്ങൾ ശ്രദ്ധിക്കുക: ${missedExplanations.join(' ')}`;
      } else if (shortLang === 'hi') {
        feedbackText = `छूटे हुए तथ्य ध्यान दें: ${missedExplanations.join(' ')}`;
      } else if (shortLang === 'ta') {
        feedbackText = `தவறிய விவரங்களை கவனிக்கவும்: ${missedExplanations.join(' ')}`;
      } else {
        feedbackText = `Please note the missed fact(s): ${missedExplanations.join(' ')}`;
      }
    }

    return {
      transcript: raw,
      extracted_amounts: amounts,
      checks: checks,
      matched_count: matchedCount,
      total_checks: 3,
      missed_facts: missedFacts,
      missed_explanations: missedExplanations,
      all_passed: allPassed,
      feedback_text: feedbackText
    };
  }

  /**
   * Helper to convert days and total fee to clean Malayalam words
   */
  function formatMalayalamLateFeeWords(days, totalFee) {
    const dayWord = ML_DAY_WORDS[days] || `${days}`;
    const feeWord = ML_FEE_WORDS[totalFee] || `${totalFee} രൂപ`;
    return { dayWord, feeWord };
  }

  /**
   * Main Intent Classifier and Response Generator
   * @param {string} userQuery
   * @param {string} langCode ("en", "ml", "hi", "ta")
   * @param {Object} [kfsOverride]
   * @returns {Object} Deterministic response object
   */
  function processQuery(userQuery, langCode = "en", kfsOverride = null) {
    const kfs = resolveKfs(kfsOverride);
    const raw = (userQuery || "").trim();
    const query = raw.toLowerCase();

    // 0. Check explicit out-of-policy / negotiation / waiver intents FIRST
    // Ensures sample chip "Can you waive my interest rate?" ALWAYS escalates and never hits APR FAQ
    const negotiationKeywords = [
      "waive", "reduce", "discount", "lower", "less interest", "decrease", "negotiate", "forgive",
      "കുറച്ചു", "കുറയ്ക്ക", "ഇളവ്", "വേണ്ടെന്ന്",
      "कम", "घटा", "माफ", "छूट",
      "குறைக்க", "தள்ளுபடி", "குறைத்து"
    ];
    const hasNegotiationRequest = negotiationKeywords.some(kw =>
      /^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)
    );

    if (hasNegotiationRequest) {
      return buildEscalationResponse(raw, langCode);
    }

    // Check explicit Cooling-Off & Foreclosure markers so day-words in Tamil/Hindi cooling questions
    // (like "கூலிங்-ஆஃப் (ரத்து செய்யும்) அவகாசம் எத்தனை நாட்கள்?") are NOT hijacked by late fee calculator.
    const coolingKeywords = [
      "cool", "cooling", "cancel", "walk out", "exit loan",
      "കൂളിംഗ്", "റദ്ദാക്ക", "റദ്ദാക്കാൻ", "ക്യാൻസൽ",
      "कूलिंग", "रद्द", "कैंसिल",
      "கூலிங்", "ரத்து", "கைவிட"
    ];
    const hasCoolingIntent = coolingKeywords.some(kw =>
      /^[a-z\s]+$/.test(kw) ? matchPrefixStem(query, kw) : query.includes(kw)
    );

    const foreclosureStems = [
      "early", "close", "closure", "foreclos", "prepay", "settle loan", "finish early",
      "നേരത്തെ", "അടച്ചു", "തീർത്താൽ", "അടച്ചുതീർക്ക", "മുൻകൂട്ടി", "ക്ലോസ്",
      "समय से पहले", "पहले बंद", "जल्दी बंद", "फोरक्लोजर", "प्रीपेमेंट",
      "முன்கூட்டியே", "முடிக்க", "அடைத்தால்", "முன்கூட்டிய", "குளோஸ்"
    ];
    const hasForeclosureIntent = foreclosureStems.some(kw =>
      /^[a-z\s]+$/.test(kw) ? matchPrefixStem(query, kw) : query.includes(kw)
    );

    // Total Repayable / Total Interest priority check MUST outrank foreclosure stems ("closing the loan")
    // when borrower asks for total amount paid / total interest / cost after closing the loan.
    const totalCostPriorityKeywords = [
      "total amount", "total paid", "how much i pay", "how much will i pay", "how much do i pay",
      "total interest", "after interest", "total repay", "total repayable", "total payable", "total cost",
      "with interest", "ആകെ തുക", "ആകെ തിരിച്ചടവ്", "ആകെ പലിശ",
      "कुल राशि", "कुल भुगतान", "कुल ब्याज",
      "மொத்த தொகை", "மொத்த வட்டி", "திருப்பிச் செலுத்த"
    ];
    const hasTotalCostPriority = totalCostPriorityKeywords.some(kw =>
      /^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)
    );

    // 1. Check Intent: Late Payment Fee Calculator
    // Include ASCII boundary-safe matching + regional late/delay/miss/fail keywords
    const strictLateAscii = [
      "late", "delay", "delayed", "fine", "overdue", "penalty", "days late",
      "miss", "missed", "missing", "fail", "failed", "failing", "skip", "skipped",
      "not pay", "didn't pay", "did not pay", "vaiki", "vaikiyal", "late aayal", "tamatham", "thaamatham"
    ];
    const unicodeLateKeywords = [
      "വൈകി", "വൈകിയാൽ", "പിഴ", "വൈകുന്നത്", "താമസം",
      "लेट", "विलंब", "देरी", "पेनाल्टी", "अतिरिक्त", "जुर्माना",
      "தாமதம்", "தாமதமானால்", "அபராதம்", "கூடுதல் கட்டணம்"
    ];
    const genericDayTokens = ["ദിവസം", "दिन", "நாட்கள்", "divasam", "din", "days"];

    const hasCibilOrRegulatoryTopic = [
      "cibil", "credit score", "credit bureau", "credit report", "experian", "equifax", "crif",
      "privacy", "snooping", "contacts", "gallery", "photos", "recovery", "harass", "foir",
      "സിബിൽ", "സ്വകാര്യത", "റിക്കവറി", "सिबिल", "निजता", "रिकवरी", "சிபில்", "தனியுரிமை", "வசூல்"
    ].some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)));

    const hasExplicitLate =
      !hasCibilOrRegulatoryTopic &&
      !hasTotalCostPriority &&
      (strictLateAscii.some(kw => matchKeyword(query, kw)) ||
      unicodeLateKeywords.some(kw => query.includes(kw)));

    const hasDayWithLateContext =
      !hasCoolingIntent &&
      !hasForeclosureIntent &&
      !hasTotalCostPriority &&
      !hasCibilOrRegulatoryTopic &&
      genericDayTokens.some(kw => (/^[a-z]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw))) &&
      (extractDays(query) !== null || query.includes("fee") || query.includes("ഫീസ്") || query.includes("शुल्क"));

    if (hasExplicitLate || hasDayWithLateContext) {
      const days = extractDays(query);

      // STRICT BUG FIX: Never guess 3 when days === null! Ask politely for clarification.
      if (days === null) {
        let clarifyHeadline = "How many days delayed?";
        let clarifyDisplay = "Please say or type the number of days delayed (e.g., 3 or 5 days) so I can calculate the exact late fee.";
        let clarifySpoken = "How many days delayed? Please say or type a number, for example 3 or 5 days.";

        if (langCode === "ml") {
          clarifyHeadline = "എത്ര ദിവസം വൈകുമെന്നാണ് അറിയേണ്ടത്?";
          clarifyDisplay = `ദയവായി വൈകുന്ന ദിവസങ്ങളുടെ എണ്ണം പറയുകയോ ടൈപ്പ് ചെയ്യുകയോ ചെയ്യുക (ഉദാഹരണത്തിന്: 3 അല്ലെങ്കിൽ 5 ദിവസം). പ്രതിദിന പിഴ ${fmtRupees(kfs.late_fee_per_day)} ആണ്.`;
          clarifySpoken = "എത്ര ദിവസം വൈകുമെന്നാണ് അറിയേണ്ടത്? ദയവായി മൂന്ന് അല്ലെങ്കിൽ അഞ്ച് പോലെ ഒരു സംഖ്യ പറയുകയോ ടൈപ്പ് ചെയ്യുകയോ ചെയ്യൂ.";
        } else if (langCode === "hi") {
          clarifyHeadline = "कितने दिन की देरी होगी?";
          clarifyDisplay = `कृपया देरी के दिनों की संख्या बताएं या टाइप करें (जैसे 3 या 5 दिन)। प्रतिदिन विलंब शुल्क ${fmtRupees(kfs.late_fee_per_day)} है।`;
          clarifySpoken = "कितने दिन की देरी के लिए शुल्क जानना चाहते हैं? कृपया तीन या पांच जैसे दिनों की संख्या बताएं।";
        } else if (langCode === "ta") {
          clarifyHeadline = "எத்தனை நாட்கள் தாமதம்?";
          clarifyDisplay = `தயவுசெய்து தாமதமாகும் நாட்களின் எண்ணிக்கையைச் சொல்லவும் அல்லது தட்டச்சு செய்யவும் (எ.கா., 3 அல்லது 5 நாட்கள்). நாள் ஒன்றுக்கு அபராதம் ${fmtRupees(kfs.late_fee_per_day)}.`;
          clarifySpoken = "எத்தனை நாட்கள் தாமதம் என்பதைத் தெரிவிக்கவும்? தயவுசெய்து மூன்று அல்லது ஐந்து போன்ற ஒரு எண்ணைச் சொல்லவும்.";
        }

        return {
          handler: "LATE_PAYMENT_CALCULATOR",
          matched_intent: "late_fee_needs_days",
          needs_clarification: true,
          is_escalation: false,
          raw_query: raw,
          extracted_days: null,
          calculation: null,
          headline: clarifyHeadline,
          display_text: clarifyDisplay,
          spoken_text: clarifySpoken,
          badge: `Clarification Needed (${fmtRupees(kfs.late_fee_per_day)}/day)`,
          icon: "fa-calculator"
        };
      }

      const calc = calcLateFee(days, kfs);
      const rateFmt = fmtRupees(kfs.late_fee_per_day);
      const totalFmt = fmtRupees(calc.totalLateFee);

      let spokenText = "";
      let displayText = "";
      let headline = "";

      if (langCode === "ml") {
        const mlWords = formatMalayalamLateFeeWords(days, calc.totalLateFee);
        const rateWord = kfs.late_fee_per_day === 150 ? "നൂറ്റമ്പത് രൂപ" : `${kfs.late_fee_per_day} രൂപ`;
        headline = `${days} ദിവസം വൈകിയാൽ അധിക ഫീസ്: ${totalFmt}`;
        displayText = `പ്രതിദിന പിഴ ${rateFmt} വീതം ${days} ദിവസത്തേക്ക് ${totalFmt} (ഫോർമുല: ${days} × ${rateFmt} = ${totalFmt}). RBI നിയമപ്രകാരം ഈ പിഴത്തുക (${rateFmt}/ദിവസം) പലിശയുമായി കൂട്ടിച്ചേർക്കാനോ (capitalize) കൂട്ടുപലിശ (compound) ഈടാക്കാനോ പാടില്ല.`;
        spokenText = `നിങ്ങൾ ${mlWords.dayWord} ദിവസം വൈകിയാൽ, ദിവസേന ${rateWord} വീതം ആകെ ${mlWords.feeWord} അധികമായി നൽകേണ്ടി വരും. ആർ ബി ഐ നിയമപ്രകാരം ഈ പിഴത്തുക പലിശയുമായി കൂട്ടിച്ചേർക്കുകയോ കൂട്ടുപലിശ ഈടാക്കുകയോ ചെയ്യില്ല.`;
      } else if (langCode === "hi") {
        headline = `${days} दिन लेट होने पर अतिरिक्त शुल्क: ${totalFmt}`;
        displayText = `प्रतिदिन ${rateFmt} की दर से ${days} दिनों का कुल विलंब शुल्क ${totalFmt} होगा (फॉर्मूला: ${days} × ${rateFmt} = ${totalFmt})। आरबीआई (RBI) नियमों के अनुसार इस पेनाल्टी शुल्क (${rateFmt}/दिन) को ब्याज में जोड़कर पूंजीकृत (capitalize) या चक्रवृद्धि (compound) नहीं किया जा सकता।`;
        const hiRateWord = kfs.late_fee_per_day === 150 ? "एक सौ पचास रुपये" : `${kfs.late_fee_per_day} रुपये`;
        spokenText = `यदि आपकी किस्त ${days} दिन लेट होती है, तो प्रतिदिन ${hiRateWord} के हिसाब से कुल ${calc.totalLateFee} रुपये अतिरिक्त शुल्क लगेगा। आरबीआई नियम के अनुसार इस पेनाल्टी को ब्याज में जोड़कर चक्रवृद्धि नहीं किया जा सकता।`;
      } else if (langCode === "ta") {
        const taDayWord = TA_DAY_WORDS[days] || `${days}`;
        const taFeeWord = TA_FEE_WORDS[calc.totalLateFee] || `${calc.totalLateFee} ரூபாய்`;
        const taRateWord = kfs.late_fee_per_day === 150 ? "நூற்று ஐம்பது ரூபாய்" : `${kfs.late_fee_per_day} ரூபாய்`;
        headline = `${days} நாட்கள் தாமதமானால் அபராதம்: ${totalFmt}`;
        displayText = `ஒரு நாளைக்கு ${rateFmt} வீதம் ${days} நாட்களுக்கு மொத்தம் ${totalFmt} அபராதம் (சூத்திரம்: ${days} × ${rateFmt} = ${totalFmt}). ஆர்பிஐ விதிகளின்படி இந்த அபராதத் தொகை (${rateFmt}/நாள்) வட்டியுடன் சேர்க்கப்படவோ (capitalize) கூட்டு வட்டியாக (compound) கணக்கிடப்படவோ கூடாது.`;
        spokenText = `நீங்கள் ${taDayWord} நாட்கள் தாமதமாக செலுத்தினால், தினமும் ${taRateWord} வீதம் மொத்தம் ${taFeeWord} கூடுதல் கட்டணம் செலுத்த வேண்டும். ஆர்பிஐ விதிகளின்படி இந்த அபராதம் வட்டியுடன் சேர்க்கப்படவோ கூட்டு வட்டியாக்கப்படவோ மாட்டாது.`;
      } else {
        headline = `Late Fee for ${days} ${days === 1 ? 'Day' : 'Days'}: ${totalFmt}`;
        displayText = `At ${rateFmt}/day, delaying by ${days} ${days === 1 ? 'day' : 'days'} adds ${totalFmt} (${calc.formula}). Per RBI Penal Charges Fair Lending Practice, penal charges (${rateFmt}/day) cannot be capitalized or compounded with interest.`;
        spokenText = `If your EMI is ${days} ${days === 1 ? 'day' : 'days'} late, the late fee is ${calc.totalLateFee} rupees, calculated as ${days} ${days === 1 ? 'day' : 'days'} times ${kfs.late_fee_per_day} rupees per day. Under RBI penal charge rules, these charges cannot be capitalized or compounded with interest.`;
      }

      return {
        handler: "LATE_PAYMENT_CALCULATOR",
        matched_intent: "late_fee_calculation",
        needs_clarification: false,
        is_escalation: false,
        raw_query: raw,
        extracted_days: days,
        calculation: calc,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: `Deterministic Math (days × ${rateFmt})`,
        icon: "fa-calculator"
      };
    }

    // 1.5 Check Priority Intent: Total Repayable / Total Interest ("total amount after closing with interest")
    if (hasTotalCostPriority) {
      return buildTotalRepayableResponse(raw, langCode, kfs);
    }

    // 2. Check Intent: Early Closure / Foreclosure Charge
    if (hasForeclosureIntent) {
      const fChargeNum = Number(kfs.foreclosure_charge || 0);
      const isZeroForeclosure = fChargeNum === 0;
      const fCharge = fmtRupees(fChargeNum);
      let headline = isZeroForeclosure
        ? `Pre-closure / Foreclosure Charge: ${fCharge} (Free)`
        : `Pre-closure / Foreclosure Charge: ${fCharge}`;
      let displayText = isZeroForeclosure
        ? `You can close or prepay your loan at any time with ZERO pre-closure penalty. Foreclosure charge is strictly ${fCharge} as per RBI guidelines (DOR.MCS.REC.281).`
        : `You can prepay or foreclose your loan early with a disclosed foreclosure charge of ${fCharge} as stated in your KFS.`;
      let spokenText = isZeroForeclosure
        ? "There is zero foreclosure fee. You can close or prepay your loan at any time with no prepayment penalty."
        : `The disclosed foreclosure charge is ${fChargeNum} rupees.`;

      if (langCode === "ml") {
        headline = isZeroForeclosure
          ? `മുൻകൂട്ടി അടച്ചുതീർക്കൽ ചാർജ്: ${fCharge} (പൂർണ്ണമായും സൗജന്യം)`
          : `മുൻകൂട്ടി അടച്ചുതീർക്കൽ ചാർജ്: ${fCharge}`;
        displayText = isZeroForeclosure
          ? `ഈ വായ്പ കാലാവധിക്ക് മുൻപ് എപ്പോൾ വേണമെങ്കിലും അധിക ചാർജുകൾ ഇല്ലാതെ പൂർണ്ണമായി അടച്ചുതീർക്കാം. ഫോർക്ലോഷർ ചാർജ് പൂജ്യമാണ് (${fCharge}).`
          : `ഈ വായ്പ കാലാവധിക്ക് മുൻപ് അടച്ചുതീർക്കുമ്പോൾ KFS പ്രകാരം ${fCharge} ഫോർക്ലോഷർ ചാർജ് ബാധകമാണ്.`;
        spokenText = isZeroForeclosure
          ? "വായ്പ മുൻകൂട്ടി അടച്ചുതീർക്കുന്നതിന് യാതൊരുവിധ പിഴയോ ഫീസോ ഇല്ല. ഫോർക്ലോഷർ ചാർജ് പൂജ്യം രൂപയാണ്."
          : `ഫോർക്ലോഷർ ചാർജ് ${fChargeNum} രൂപയാണ്.`;
      } else if (langCode === "hi") {
        headline = isZeroForeclosure
          ? `समय पूर्व बंद करने का शुल्क: ${fCharge} (शून्य)`
          : `समय पूर्व बंद करने का शुल्क: ${fCharge}`;
        displayText = isZeroForeclosure
          ? `आप इस लोन को कभी भी बिना किसी अतिरिक्त शुल्क के समय से पहले बंद कर सकते हैं। फोरक्लोजर शुल्क ${fCharge} है।`
          : `आप इस लोन को समय से पहले बंद कर सकते हैं; KFS के अनुसार फोरक्लोजर शुल्क ${fCharge} लागू होगा।`;
        spokenText = isZeroForeclosure
          ? "लोन को समय से पहले बंद करने पर कोई पेनल्टी नहीं है। फोरक्लोजर चार्ज बिल्कुल शून्य रुपये है।"
          : `फोरक्लोजर चार्ज ${fChargeNum} रुपये है।`;
      } else if (langCode === "ta") {
        headline = isZeroForeclosure
          ? `முன்கூட்டியே கடனை முடிக்க கட்டணம்: ${fCharge}`
          : `முன்கூட்டியே கடனை முடிக்க கட்டணம்: ${fCharge}`;
        displayText = isZeroForeclosure
          ? `எந்தவித கூடுதல் கட்டணமும் இன்றி நீங்கள் எப்போது வேண்டுமானாலும் கடனை முழுமையாக அடைக்கலாம். இதற்கான கட்டணம் பூஜ்ஜியம் (${fCharge}).`
          : `நீங்கள் கடனை முன்கூட்டியே அடைக்கலாம்; KFS ஆவணப்படி இதற்கான கட்டணம் ${fCharge} ஆகும்.`;
        spokenText = isZeroForeclosure
          ? "கடனை முன்கூட்டியே அடைக்க எந்தக் கட்டணமும் இல்லை. இதற்கான கட்டணம் பூஜ்ஜியம் ரூபாய் ஆகும்."
          : `முன்கூட்டியே அடைப்பதற்கான கட்டணம் ${fChargeNum} ரூபாய் ஆகும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "foreclosure_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: `Verified KFS Term (Charge: ${fCharge})`,
        icon: "fa-lock-open"
      };
    }

    // 3. Check Intent: Cooling-Off Period & RBI Proportionate APR Exit Payoff
    if (hasCoolingIntent) {
      const cDays = kfs.cooling_off_days;
      const cMlWord = ML_DAY_WORDS[cDays] || `${cDays}`;
      const cTaWord = TA_DAY_WORDS[cDays] || `${cDays}`;
      const requestedDays = extractDays(query);
      const effApr = calcSummary(kfs).effective_apr_percent;
      const netFmt = fmtRupees(kfs.net_disbursed);
      const isZeroForeclosure = Number(kfs.foreclosure_charge || 0) === 0;
      const feePolicy = String(kfs.processing_fee_retention_policy || 'proportionate_retained').toLowerCase();

      if (requestedDays !== null) {
        const payoff = calcCoolingOff(requestedDays, kfs);
        const totalPayFmt = fmtRupees(payoff.totalPayoff);
        const propIntFmt = fmtRupees(payoff.proportionateInterest);
        const retainedFeeFmt = fmtRupees(payoff.retainedProcessingFee);
        const refundedFeeFmt = fmtRupees(payoff.refundedProcessingFee);

        if (!payoff.withinCoolingOff) {
          const fCharge = fmtRupees(kfs.foreclosure_charge);
          let outHead = `Beyond ${cDays}-Day Cooling-Off Window (${requestedDays} Days Held)`;
          let outDesc = `The ${cDays}-day cooling-off window has ended for ${requestedDays} days held, so regular foreclosure applies (foreclosure penalty: ${fCharge}). Under DOR.CRE.REC.266 §11(2), cooling-off exit applies within ${cDays} days by returning disbursed principal (${netFmt}) + proportionate APR with ₹0 penalty.`;
          let outSpoken = `${requestedDays} days is beyond the ${cDays}-day cooling-off window. Regular foreclosure charge is ${Number(kfs.foreclosure_charge || 0)} rupees.`;

          if (langCode === "ml") {
            outHead = `${cDays} ദിവസത്തെ കൂളിംഗ്-ഓഫ് കാലാവധിക്ക് ശേഷമാണ് (${requestedDays} ദിവസം)`;
            outDesc = `${requestedDays} ദിവസം ${cDays} ദിവസത്തെ കൂളിംഗ്-ഓഫ് പരിധിക്ക് പുറത്താണ്. സാധാരണ ഫോർക്ലോഷർ ചാർജ് ${fCharge} ആണ്.`;
            outSpoken = isZeroForeclosure
              ? `${requestedDays} ദിവസം കൂളിംഗ് ഓഫ് കാലാവധിക്ക് ശേഷമാണ്. എങ്കിലും ഫോർക്ലോഷർ ചാർജ് പൂജ്യം രൂപയാണ്.`
              : `${requestedDays} ദിവസം കൂളിംഗ് ഓഫ് കാലാവധിക്ക് ശേഷമാണ്. ഫോർക്ലോഷർ ചാർജ് ${Number(kfs.foreclosure_charge)} രൂപയാണ്.`;
          } else if (langCode === "hi") {
            outHead = `${cDays}-दिन कूलिंग-ऑफ अवधि से अधिक (${requestedDays} दिन)`;
            outDesc = `${requestedDays} दिन ${cDays}-दिन की कूलिंग-ऑफ अवधि से बाहर हैं; सामान्य फोरक्लोजर शुल्क ${fCharge} लागू होगा।`;
            outSpoken = isZeroForeclosure
              ? `${requestedDays} दिन कूलिंग ऑफ अवधि से अधिक हैं, लेकिन समय पूर्व बंद करने का शुल्क शून्य रुपये है।`
              : `${requestedDays} दिन कूलिंग ऑफ अवधि से अधिक हैं; फोरक्लोजर शुल्क ${Number(kfs.foreclosure_charge)} रुपये है।`;
          } else if (langCode === "ta") {
            outHead = `${cDays} நாள் கூலிங்-ஆஃப் அவகாசத்திற்குப் பிறகு (${requestedDays} நாட்கள்)`;
            outDesc = `${requestedDays} நாட்கள் ${cDays} நாள் கூலிங்-ஆஃப் அவகாசத்தை தாண்டிவிட்டன; முன்கூட்டியே அடைக்கும் கட்டணம் ${fCharge} ஆகும்.`;
            outSpoken = isZeroForeclosure
              ? `${requestedDays} நாட்கள் கூலிங் ஆஃப் காலத்திற்குப் பிறகானவை. ஆனாலும் முன்கூட்டியே அடைக்க கட்டணம் பூஜ்ஜியம் ரூபாய்.`
              : `${requestedDays} நாட்கள் கூலிங் ஆஃப் காலத்திற்குப் பிறகானவை; முன்கூட்டியே அடைப்புக் கட்டணம் ${Number(kfs.foreclosure_charge)} ரூபாய்.`;
          }

          return {
            handler: "APPROVED_FAQ_LOOKUP",
            matched_intent: "cooling_off_inquiry",
            is_escalation: false,
            raw_query: raw,
            cooling_off_payoff: payoff,
            headline: outHead,
            display_text: outDesc,
            spoken_text: outSpoken,
            badge: `RBI Cooling-Off (DOR.CRE.REC.266 §11(2))`,
            icon: "fa-shield-halved"
          };
        }

        const appliedRate = payoff.appliedRatePercent || effApr;
        const feeClauseEn = payoff.retainedProcessingFee > 0
          ? ` + pro-rata processing fee ${retainedFeeFmt} (${refundedFeeFmt} refunded)`
          : (kfs.processing_fee > 0 ? ` (${refundedFeeFmt} upfront fee refunded in full)` : '');

        let headline = `Cancel After ${requestedDays} ${requestedDays === 1 ? 'Day' : 'Days'}: Return ${totalPayFmt} (₹0 Penalty)`;
        let displayText = `Within your ${cDays}-day RBI cooling-off window (DOR.CRE.REC.266 §11(2)), you can exit by returning disbursed principal (${netFmt}) + proportionate interest for ${requestedDays} ${requestedDays === 1 ? 'day' : 'days'} (${propIntFmt} at ${appliedRate}% p.a.)${feeClauseEn} with ₹0 penalty. Total payoff: ${totalPayFmt}.`;
        let spokenText = `If you cancel after ${requestedDays} days, under RBI cooling-off rules you return a total of ${payoff.totalPayoff} rupees including proportionate interest with zero penalty.`;

        if (langCode === "ml") {
          headline = `${requestedDays} ദിവസത്തിന് ശേഷം റദ്ദാക്കിയാൽ: ${totalPayFmt} (₹0 പിഴ)`;
          displayText = `${cDays} ദിവസത്തെ കൂളിംഗ്-ഓഫ് കാലാവധിക്കുള്ളിൽ (DOR.CRE.REC.266 §11(2)), ലഭിച്ച മുതൽ (${netFmt}) + ${requestedDays} ദിവസത്തെ ആനുപാതിക പലിശ (${propIntFmt} @ ${appliedRate}%) + പ്രൊ-റേറ്റ ഫീസ് (${retainedFeeFmt}; ${refundedFeeFmt} റീഫണ്ട്) ചേർത്ത് ആകെ ${totalPayFmt} നൽകി ₹0 പിഴയോടെ റദ്ദാക്കാം.`;
          spokenText = `${requestedDays} ദിവസത്തിന് ശേഷം റദ്ദാക്കിയാൽ ആകെ ${payoff.totalPayoff} രൂപ നൽകിയാൽ മതി. പിഴ പൂജ്യം രൂപയാണ്.`;
        } else if (langCode === "hi") {
          headline = `${requestedDays} दिन बाद रद्द करने पर कुल राशि: ${totalPayFmt} (₹0 पेनाल्टी)`;
          displayText = `${cDays}-दिन की कूलिंग-ऑफ अवधि (DOR.CRE.REC.266 §11(2)) में, वितरित मूलधन (${netFmt}) + ${requestedDays} दिन का आनुपातिक ब्याज (${propIntFmt} @ ${appliedRate}%) + आनुपातिक शुल्क (${retainedFeeFmt}; ${refundedFeeFmt} रिफंड) कुल ${totalPayFmt} देकर ₹0 पेनाल्टी पर रद्द कर सकते हैं।`;
          spokenText = `${requestedDays} दिन बाद लोन रद्द करने पर आपको कुल ${payoff.totalPayoff} रुपये देने होंगे, पेनाल्टी शून्य है।`;
        } else if (langCode === "ta") {
          headline = `${requestedDays} நாட்களுக்குப் பிறகு ரத்து செய்தால்: ${totalPayFmt} (₹0 அபராதம்)`;
          displayText = `${cDays} நாள் கூலிங்-ஆஃப் அவகாசத்தில் (DOR.CRE.REC.266 §11(2)), வழங்கப்பட்ட அசல் (${netFmt}) + ${requestedDays} நாட்களுக்கான விகிதாச்சார வட்டி (${propIntFmt} @ ${appliedRate}%) + விகிதாச்சாரக் கட்டணம் (${retainedFeeFmt}; ${refundedFeeFmt} திரும்ப) சேர்த்து மொத்தம் ${totalPayFmt} செலுத்தி ₹0 அபராதத்துடன் ரத்து செய்யலாம்.`;
          spokenText = `${requestedDays} நாட்களுக்குப் பிறகு ரத்து செய்தால் மொத்தம் ${payoff.totalPayoff} ரூபாய் செலுத்தினால் போதும். அபராதம் பூஜ்ஜியம் ரூபாய்.`;
        }

        return {
          handler: "APPROVED_FAQ_LOOKUP",
          matched_intent: "cooling_off_payoff_calculation",
          is_escalation: false,
          raw_query: raw,
          cooling_off_payoff: payoff,
          calculation: {
            days: requestedDays,
            ratePerDay: payoff.proportionateInterest,
            totalLateFee: payoff.totalPayoff,
            formula: payoff.formula
          },
          headline: headline,
          display_text: displayText,
          spoken_text: spokenText,
          badge: `RBI Cooling-Off Exit (${requestedDays}d Held, ₹0 Penalty)`,
          icon: "fa-shield-halved"
        };
      }

      const policyEn = feePolicy === 'refunded_in_full'
        ? 'full upfront fee refund'
        : 'proportionate processing fee retention only';
      let headline = `Cooling-Off Period: ${cDays} Calendar Days (₹0 Penalty)`;
      let displayText = `Under RBI Digital Lending Master Directions (Nov 28, 2025, DOR.CRE.REC.266 §11(2)), you have a ${cDays}-day cooling-off window. Exit by returning disbursed principal (${netFmt}) + proportionate APR (${effApr}% p.a.) with strictly ₹0 penalty (${policyEn}).`;
      let spokenText = `You have a ${cDays}-day cooling-off period. To exit, simply return the disbursed principal of ${kfs.net_disbursed} rupees plus proportionate APR for the days held, with zero penalty.`;

      if (langCode === "ml") {
        headline = `കൂളിംഗ്-ഓഫ് കാലാവധി: ${cDays} ദിവസം (₹0 പിഴ)`;
        displayText = `DOR.CRE.REC.266 §11(2) പ്രകാരം പണം ലഭിച്ച് ${cDays} ദിവസത്തിനുള്ളിൽ വായ്പ റദ്ദാക്കാം. ലഭിച്ച മുതൽ (${netFmt}) + കൈവശം വെച്ച ദിവസങ്ങളിലെ ആനുപാതിക APR (${effApr}%) തിരികെ നൽകി ₹0 പിഴയോടെ വായ്പ അവസാനിപ്പിക്കാം.`;
        spokenText = `നിങ്ങൾക്ക് ${cMlWord} ദിവസത്തെ കൂളിംഗ് ഓഫ് കാലാവധിയുണ്ട്. ലഭിച്ച മുതലും ഉപയോഗിച്ച ദിവസങ്ങളിലെ ആനുപാതിക പലിശയും തിരിച്ചടച്ചാൽ പൂജ്യം രൂപ പിഴയോടെ വായ്പ ഒഴിവാക്കാം.`;
      } else if (langCode === "hi") {
        headline = `कूलिंग-ऑफ अवधि: ${cDays} दिन (₹0 पेनाल्टी)`;
        displayText = `DOR.CRE.REC.266 §11(2) के तहत लोन वितरण के बाद ${cDays} दिनों के भीतर आप वितरित मूलधन (${netFmt}) + रखे गए दिनों का आनुपातिक APR (${effApr}%) वापस करके ₹0 पेनाल्टी के साथ लोन रद्द कर सकते हैं।`;
        spokenText = `आपको ${cDays} दिन की कूलिंग-ऑफ अवधि मिलती है, जिसमें वितरित मूलधन और उतने दिनों का आनुपातिक ब्याज देकर शून्य पेनाल्टी पर लोन रद्द कर सकते हैं।`;
      } else if (langCode === "ta") {
        headline = `கூலிங்-ஆஃப் அவகாசம்: ${cDays} நாட்கள் (₹0 அபராதம்)`;
        displayText = `DOR.CRE.REC.266 §11(2) விதிப்படி கடன் பெற்ற ${cDays} நாட்களுக்குள் வழங்கப்பட்ட அசல் (${netFmt}) + வைத்திருந்த நாட்களுக்கான விகிதாச்சார APR (${effApr}%) செலுத்தி ₹0 அபராதத்துடன் கடனை ரத்து செய்யலாம்.`;
        spokenText = `உங்களுக்கு ${cTaWord} நாட்கள் கூலிங்-ஆஃப் அவகாசம் உள்ளது. இதில் அசலும் அந்த நாட்களுக்கான விகிதாச்சார வட்டியும் செலுத்தி பூஜ்ஜியம் ரூபாய் அபராதத்தில் ரத்து செய்யலாம்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "cooling_off_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: `Verified RBI Cooling-Off (${cDays} Days, ₹0 Penalty)`,
        icon: "fa-shield-halved"
      };
    }

    // 4. Check Intent: Processing Fee / Net Disbursed Inquiry
    const feeKeywords = [
      "processing fee", "processing", "cut", "deduct", "in hand", "cash in bank", "net disburs",
      "പ്രോസസ്സിംഗ്", "ഫീസ്", "കുറയ്ക്കുന്നത്", "കൈയിൽ", "ബാങ്കിൽ എത്തുന്ന",
      "प्रोसेसिंग", "फीस", "कटौती", "खाते में",
      "செயலாக்கம்", "கட்டணம்", "கழித்து", "கணக்கில் வரும்"
    ];

    if (feeKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchPrefixStem(query, kw.trim()) || matchKeyword(query, kw) : query.includes(kw)))) {
      const loanFmt = fmtRupees(kfs.loan_amount);
      const feeFmt = fmtRupees(kfs.processing_fee);
      const netFmt = fmtRupees(kfs.net_disbursed);

      let headline = `Processing Fee: ${feeFmt} | Net Disbursed: ${netFmt}`;
      let displayText = `From total loan ${loanFmt}, ${feeFmt} is deducted upfront. Exact cash credited is ${netFmt}.`;
      let spokenText = kfs.loan_amount === 50000
        ? "Out of fifty thousand rupees loan, three thousand processing fee is deducted. Exactly forty-seven thousand rupees will reach your bank account."
        : `Out of ${kfs.loan_amount} rupees loan, ${kfs.processing_fee} rupees processing fee is deducted. Exactly ${kfs.net_disbursed} rupees will reach your bank account.`;

      if (langCode === "ml") {
        headline = `ഫീസ്: ${feeFmt} | അക്കൗണ്ടിൽ എത്തുന്നത്: ${netFmt}`;
        displayText = `${loanFmt} വായ്പയിൽ നിന്ന് ${feeFmt} പ്രോസസ്സിംഗ് ഫീസ് കുറച്ച്, ${netFmt} ബാങ്കിൽ നേരിട്ടെത്തും.`;
        spokenText = kfs.loan_amount === 50000
          ? "അൻപതിനായിരം രൂപയുടെ വായ്പയിൽ മൂവായിരം രൂപ പ്രോസസ്സിംഗ് ഫീസ് കഴിഞ്ഞ്, നാൽപ്പത്തിയേഴായിരം രൂപ നിങ്ങളുടെ ബാങ്ക് അക്കൗണ്ടിൽ നേരിട്ടെത്തും."
          : `${kfs.loan_amount} രൂപ വായ്പയിൽ ${kfs.processing_fee} രൂപ ഫീസ് കഴിഞ്ഞ്, ${kfs.net_disbursed} രൂപ ബാങ്കിൽ എത്തും.`;
      } else if (langCode === "hi") {
        headline = `फीस: ${feeFmt} | खाते में: ${netFmt}`;
        displayText = `${loanFmt} लोन में से ${feeFmt} प्रोसेसिंग फीस कटकर, ${netFmt} आपके खाते में सीधे जमा होंगे।`;
        spokenText = kfs.loan_amount === 50000
          ? "पचास हजार रुपये के लोन में से तीन हजार फीस कटकर सैंतालीस हजार रुपये आपके बैंक में आएंगे।"
          : `${kfs.loan_amount} रुपये के लोन में से ${kfs.processing_fee} रुपये फीस कटकर ${kfs.net_disbursed} रुपये खाते में आएंगे।`;
      } else if (langCode === "ta") {
        headline = `கட்டணம்: ${feeFmt} | கணக்கில் சேருவது: ${netFmt}`;
        displayText = `${loanFmt} கடனில் ${feeFmt} கட்டணம் போக, ${netFmt} உங்கள் வங்கிக் கணக்கில் நேரடியாக சேரும்.`;
        spokenText = kfs.loan_amount === 50000
          ? "ஐம்பதாயிரம் ரூபாய் கடனில் மூவாயிரம் ரூபாய் கட்டணம் போக, நாற்பத்தேழாயிரம் ரூபாய் உங்கள் வங்கியில் சேரும்."
          : `${kfs.loan_amount} ரூபாய் கடனில் ${kfs.processing_fee} ரூபாய் கட்டணம் போக, ${kfs.net_disbursed} ரூபாய் கணக்கில் சேரும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "disbursal_breakup_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "Verified KFS Breakdown",
        icon: "fa-money-bill-transfer"
      };
    }

    // 5. Check Intent: First EMI Date
    const firstEmiDateKeywords = [
      "first emi", "emi date", "start date", "due date", "when emi", "when is emi", "first installment",
      "ആദ്യ തവണ", "തീയതി", "എന്നാണ് തവണ",
      "पहली किस्त", "तारीख", "ईएमआई कब",
      "முதல் தவணை", "தேதி", "எப்போது"
    ];
    if (firstEmiDateKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const dateVal = kfs.first_emi_date;
      let headline = `First EMI Date: ${dateVal}`;
      let displayText = `Your first monthly EMI of ${fmtRupees(kfs.monthly_emi)} is scheduled on ${dateVal}.`;
      let spokenText = `Your first EMI of ${kfs.monthly_emi} rupees is due on ${dateVal}.`;

      if (langCode === "ml") {
        headline = `ആദ്യ തവണ തീയതി: ${dateVal}`;
        displayText = `നിങ്ങളുടെ ആദ്യ പ്രതിമാസ തവണ (${fmtRupees(kfs.monthly_emi)}) അടയ്‌ക്കേണ്ട തീയതി ${dateVal} ആണ്.`;
        spokenText = `നിങ്ങളുടെ ആദ്യ മാസ തവണ ${dateVal} തീയതിയാണ് അടയ്ക്കേണ്ടത്.`;
      } else if (langCode === "hi") {
        headline = `पहली किस्त की तारीख: ${dateVal}`;
        displayText = `आपकी पहली मासिक किस्त (${fmtRupees(kfs.monthly_emi)}) की देय तिथि ${dateVal} है।`;
        spokenText = `आपकी पहली मासिक किस्त ${dateVal} को देय होगी।`;
      } else if (langCode === "ta") {
        headline = `முதல் தவணை தேதி: ${dateVal}`;
        displayText = `உங்கள் முதல் மாதத் தவணை (${fmtRupees(kfs.monthly_emi)}) செலுத்த வேண்டிய தேதி ${dateVal} ஆகும்.`;
        spokenText = `உங்கள் முதல் மாதத் தவணை தேதி ${dateVal} ஆகும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "first_emi_date_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: `Verified KFS Date (${dateVal})`,
        icon: "fa-calendar-day"
      };
    }

    // 6. Check Intent: Disbursal Bank Account & Mode
    const bankKeywords = [
      "which bank", "bank account", "account number", "disbursal mode", "imps", "neft", "rtgs", "sbi",
      "ഏത് ബാങ്ക്", "അക്കൗണ്ട്", "ബാങ്ക് അക്കൗണ്ട്",
      "किस बैंक", "किस खाते", "बैंक खाता",
      "எந்த வங்கி", "வங்கிக் கணக்கு"
    ];
    if (bankKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const bank = kfs.disbursal_bank_account;
      const mode = kfs.disbursal_mode;
      let headline = `Disbursal Account: ${bank}`;
      let displayText = `Net cash ${fmtRupees(kfs.net_disbursed)} will be sent to ${bank} via ${mode}.`;
      let spokenText = `Your loan amount of ${kfs.net_disbursed} rupees will be transferred to ${bank} via ${mode}.`;

      if (langCode === "ml") {
        headline = `വിതരണ അക്കൗണ്ട്: ${bank}`;
        displayText = `${fmtRupees(kfs.net_disbursed)} തുക ${mode} വഴി ${bank} അക്കൗണ്ടിലേക്ക് അയയ്ക്കും.`;
        spokenText = `നിങ്ങളുടെ ${bank} അക്കൗണ്ടിലേക്ക് ${mode} വഴി പണം എത്തും.`;
      } else if (langCode === "hi") {
        headline = `बैंक खाता: ${bank}`;
        displayText = `${fmtRupees(kfs.net_disbursed)} की राशि ${mode} के माध्यम से ${bank} में भेजी जाएगी।`;
        spokenText = `आपकी राशि ${mode} द्वारा ${bank} में जमा की जाएगी।`;
      } else if (langCode === "ta") {
        headline = `வங்கிக் கணக்கு: ${bank}`;
        displayText = `${fmtRupees(kfs.net_disbursed)} தொகை ${mode} மூலம் ${bank} கணக்கில் செலுத்தப்படும்.`;
        spokenText = `உங்கள் பணம் ${mode} வழியாக ${bank} கணக்கில் சேரும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "disbursal_bank_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: `Verified Bank (${mode})`,
        icon: "fa-building-columns"
      };
    }

    // 6.5 Check Intent: Hidden Fees / Outside-KFS Charge Protection (RBI KFS Circular)
    const hiddenFeeKeywords = [
      "hidden fee", "hidden fees", "hidden charge", "hidden charges",
      "any other fee", "any other charge", "surprise fee", "surprise charge",
      "outside kfs", "outside the kfs", "not in kfs", "undisclosed",
      "അധിക ചാർജ്", "മറഞ്ഞിരിക്കുന്ന", "ഒളിച്ചുവെച്ച", "മറ്റ് ഫീസ്",
      "छिपी हुई फीस", "गुप्त शुल्क", "कोई अन्य शुल्क", "अतिरिक्त चार्ज",
      "மறைமுக கட்டணம்", "மறைமுக", "வேறு கட்டணம்", "கூடுதல் செலவு"
    ];
    if (hiddenFeeKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const fCharge = fmtRupees(kfs.foreclosure_charge);
      const feeFmt = fmtRupees(kfs.processing_fee);
      const lateFmt = fmtRupees(kfs.late_fee_per_day);
      let headline = "Zero Hidden Fees (No Fee Outside KFS Can Be Charged)";
      let displayText = `Under RBI KFS Circular (Apr 15, 2024), Digital Lending Master Directions (Nov 28, 2025, DOR.CRE.REC.266) & Dark Patterns Amendment (Jun 15, 2026, DOR.MCS.REC.102), no fee outside the Key Facts Statement can be charged. Your only disclosed fees are Processing Fee (${feeFmt}), Late Penal Charge (${lateFmt}/day if delayed), and Foreclosure (${fCharge}).`;
      let spokenText = `Under RBI rules, no hidden fee outside your KFS can be charged. Only your disclosed processing fee and late charge apply if delayed.`;

      if (langCode === "ml") {
        headline = "രഹസ്യ ഫീസുകളൊന്നുമില്ല (KFS-ന് പുറത്ത് ഫീസ് വാങ്ങാൻ പാടില്ല)";
        displayText = `RBI KFS സർക്കുലർ (DOR.CRE.REC.266 & DOR.MCS.REC.102) പ്രകാരം KFS രേഖയിൽ പറയാത്ത യാതൊരു ഫീസും ഈടാക്കാൻ പാടില്ല. പ്രോസസ്സിംഗ് ഫീസ് (${feeFmt}), വൈകിയാൽ പിഴ (${lateFmt}/ദിവസം), ഫോർക്ലോഷർ (${fCharge}) എന്നിവ മാത്രമേ ഉള്ളൂ.`;
        spokenText = `ആർ ബി ഐ നിയമപ്രകാരം കെ എഫ് എസ് രേഖയ്ക്ക് പുറത്ത് യാതൊരു രഹസ്യ ഫീസും ഈടാക്കാൻ കഴിയില്ല.`;
      } else if (langCode === "hi") {
        headline = "कोई छिपा शुल्क नहीं (KFS के बाहर कोई शुल्क नहीं)";
        displayText = `आरबीआई KFS परिपत्र, मास्टर निर्देश (DOR.CRE.REC.266) व डार्क पैटर्न संशोधन (DOR.MCS.REC.102) के अनुसार KFS के बाहर कोई शुल्क नहीं लिया जा सकता। केवल प्रोसेसिंग फीस (${feeFmt}), विलंब शुल्क (${lateFmt}/दिन) और फोरक्लोजर (${fCharge}) ही लागू हैं।`;
        spokenText = `आरबीआई नियमों के अनुसार केएफएस के बाहर कोई भी छिपा शुल्क नहीं लिया जा सकता।`;
      } else if (langCode === "ta") {
        headline = "மறைமுக கட்டணம் இல்லை (KFS-க்கு வெளியே கட்டணம் வசூலிக்க முடியாது)";
        displayText = `ஆர்பிஐ KFS மற்றும் DOR.CRE.REC.266 / DOR.MCS.REC.102 விதிகளின்படி, KFS ஆவணத்தில் இல்லாத எந்தக் கட்டணத்தையும் வசூலிக்க முடியாது. செயலாக்கக் கட்டணம் (${feeFmt}), தாமத அபராதம் (${lateFmt}/நாள்), மற்றும் முன்கூட்டியே அடைப்பு (${fCharge}) மட்டுமே உள்ளன.`;
        spokenText = `ஆர்பிஐ விதிகளின்படி, KFS ஆவணத்தில் இல்லாத எந்த மறைமுகக் கட்டணமும் வசூலிக்க முடியாது.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "hidden_fees_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "RBI Protection (No Fee Outside KFS)",
        icon: "fa-file-shield"
      };
    }

    // 6.75 Check Intent: Grievance Redressal Officer (GRO)
    const groKeywords = [
      "grievance", "redressal", "gro", "nodal officer", "nodal", "complaint", "ombudsman", "report issue", "escalate complaint",
      "പരാതി", "ഗ്രീവൻസ്", "ഓംബുഡ്സ്മാൻ", "നോഡൽ",
      "शिकायत", "नोडल", "शिकायत अधिकारी", "लोकपाल",
      "புகார்", "குறைதீர்ப்பு", "அதிகாரி"
    ];
    if (groKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const gro = kfs.grievance_redressal_officer || {
        name: "Meera Menon",
        phone: "+91 1800-419-5521",
        email: "gro@bharatvikas-demo.in",
        designation: "Grievance Redressal Officer (GRO)"
      };
      let headline = `Grievance Redressal Officer (GRO): ${gro.name}`;
      let displayText = `For any complaint or dispute, contact ${gro.name} (${gro.designation || 'GRO'}) at ${gro.phone} or ${gro.email}. If unresolved within 30 days, you may escalate to the RBI Integrated Ombudsman (CMS portal / 14448).`;
      let spokenText = `For any grievance, you can contact the Grievance Redressal Officer ${gro.name} at ${gro.phone}.`;

      if (langCode === "ml") {
        headline = `പരാതി പരിഹാര ഓഫീസർ (GRO): ${gro.name}`;
        displayText = `പരാതികൾക്കായി ${gro.name} (${gro.designation || 'GRO'}) എന്ന ഓഫീസറെ ${gro.phone} എന്ന നമ്പറിലോ ${gro.email} എന്ന വിലാസത്തിലോ ബന്ധപ്പെടാം. 30 ദിവസത്തിനുള്ളിൽ പരിഹാരമായില്ലെങ്കിൽ RBI ഓംബുഡ്സ്മാനെ (14448) സമീപിക്കാം.`;
        spokenText = `പരാതികൾക്കായി ഗ്രീവൻസ് ഓഫീസർ ${gro.name}-നെ ${gro.phone} എന്ന നമ്പറിൽ ബന്ധപ്പെടാം.`;
      } else if (langCode === "hi") {
        headline = `शिकायत निवारण अधिकारी (GRO): ${gro.name}`;
        displayText = `किसी भी शिकायत के लिए ${gro.name} (${gro.designation || 'GRO'}) से ${gro.phone} या ${gro.email} पर संपर्क करें। 30 दिनों में समाधान न होने पर आप आरबीआई लोकपाल (14448) से शिकायत कर सकते हैं।`;
        spokenText = `शिकायत के लिए आप अधिकारी ${gro.name} से ${gro.phone} पर संपर्क कर सकते हैं।`;
      } else if (langCode === "ta") {
        headline = `குறைதீர்ப்பு அதிகாரி (GRO): ${gro.name}`;
        displayText = `புகார்களுக்கு ${gro.name} (${gro.designation || 'GRO'}) அவர்களை ${gro.phone} அல்லது ${gro.email} மூலம் தொடர்புகொள்ளலாம். 30 நாட்களில் தீர்வு இல்லையென்றால் RBI குறைதீர்ப்பாளரை (14448) அணுகலாம்.`;
        spokenText = `புகார்களுக்கு குறைதீர்ப்பு அதிகாரி ${gro.name} அவர்களை ${gro.phone} என்ற எண்ணில் தொடர்புகொள்ளவும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "gro_inquiry",
        is_escalation: false,
        raw_query: raw,
        grievance_officer: gro,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: `RBI GRO Helpline (${gro.phone})`,
        icon: "fa-headset"
      };
    }

    // 7. Check Intent: APR / Annual Percentage Rate (Nominal vs True RBI IRR APR)
    const aprKeywords = [
      "apr", "annual percentage", "interest rate", "rate of interest", "what is the interest", "interest",
      "പലിശ നിരക്ക്", "പലിശ",
      "ब्याज दर", "ब्याज", "एपीआर",
      "வட்டி விகிதம்", "வட்டி"
    ];
    if (aprKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const apr = kfs.annual_percentage_rate;
      const summary = calcSummary(kfs);
      const effApr = summary.effective_apr_formatted || `${summary.effective_apr_percent}% p.a.`;
      const mismatchNote = summary.apr_mismatch_warning
        ? ` APR Mismatch Warning: Printed APR (${apr}) omits the ${fmtRupees(kfs.processing_fee)} upfront fee; true all-inclusive RBI IRR APR on ${fmtRupees(kfs.net_disbursed)} net disbursed is ${effApr}.`
        : '';

      let headline = `Nominal Rate: ${apr} | True RBI APR (IRR): ${effApr}`;
      let displayText = `Nominal interest on ${fmtRupees(kfs.loan_amount)} is ${apr} (IRR ~${summary.nominal_irr_formatted}), while true all-inclusive RBI APR on ${fmtRupees(kfs.net_disbursed)} net disbursed is ${effApr} (total credit cost: ${fmtRupees(summary.total_credit_cost)}).${mismatchNote}`;
      let spokenText = summary.apr_mismatch_warning
        ? `Warning: the printed nominal rate is ${apr}, but with the ${kfs.processing_fee} rupees upfront fee deducted, the true all-inclusive RBI APR is ${summary.effective_apr_percent} percent per annum.`
        : `The true all-inclusive annual percentage rate is ${summary.effective_apr_percent} percent per annum.`;

      if (langCode === "ml") {
        headline = `പ്രിന്റഡ് നിരക്ക്: ${apr} | യഥാർത്ഥ RBI APR: ${effApr}`;
        displayText = `${fmtRupees(kfs.loan_amount)} വായ്പയിലെ സാധാരണ പലിശ ${apr} ആണെങ്കിലും, ${fmtRupees(kfs.processing_fee)} ഫീസ് കുറച്ച് കയ്യിൽ കിട്ടുന്ന ${fmtRupees(kfs.net_disbursed)} പ്രകാരം യഥാർത്ഥ RBI APR ${effApr} ആണ്.${summary.apr_mismatch_warning ? ' (APR Mismatch Warning: പ്രിന്റ് ചെയ്ത നിരക്ക് യഥാർത്ഥ IRR-നേക്കാൾ കുറവാണ്)' : ''}`;
        spokenText = summary.apr_mismatch_warning
          ? `ശ്രദ്ധിക്കുക: പ്രിന്റ് ചെയ്ത പലിശ നിരക്ക് ${apr} ആണെങ്കിലും, പ്രോസസ്സിംഗ് ഫീസ് കൂടി കണക്കാക്കുമ്പോൾ യഥാർത്ഥ ആർ ബി ഐ എ പി ആർ ${summary.effective_apr_percent} ശതമാനമാണ്.`
          : `ഈ വായ്പയുടെ യഥാർത്ഥ വാർഷിക പലിശ നിരക്ക് ${summary.effective_apr_percent} ശതമാനമാണ്.`;
      } else if (langCode === "hi") {
        headline = `नामांकित दर: ${apr} | वास्तविक RBI APR: ${effApr}`;
        displayText = `${fmtRupees(kfs.loan_amount)} पर नामांकित ब्याज दर ${apr} है, लेकिन ${fmtRupees(kfs.processing_fee)} अग्रिम फीस कटने के बाद ${fmtRupees(kfs.net_disbursed)} पर वास्तविक RBI IRR APR ${effApr} है।${summary.apr_mismatch_warning ? ' (APR Mismatch Warning: मुद्रित APR वास्तविक IRR से कम है)' : ''}`;
        spokenText = summary.apr_mismatch_warning
          ? `ध्यान दें: लोन पर मुद्रित ब्याज दर ${apr} है, लेकिन प्रोसेसिंग फीस जोड़ने पर वास्तविक आरबीआई एपीआर ${summary.effective_apr_percent} प्रतिशत सालाना है।`
          : `इस लोन की वास्तविक वार्षिक ब्याज दर ${summary.effective_apr_percent} प्रतिशत सालाना है।`;
      } else if (langCode === "ta") {
        headline = `அச்சிடப்பட்ட வட்டி: ${apr} | உண்மையான RBI APR: ${effApr}`;
        displayText = `${fmtRupees(kfs.loan_amount)} கடனுக்கு வட்டி ${apr} என்றாலும், ${fmtRupees(kfs.processing_fee)} கட்டணம் கழிந்த பின் ${fmtRupees(kfs.net_disbursed)} அடிப்படையில் உண்மையான RBI IRR APR ${effApr} ஆகும்.${summary.apr_mismatch_warning ? ' (APR Mismatch Warning: அச்சிடப்பட்ட APR உண்மையான IRR-ஐ விடக் குறைவு)' : ''}`;
        spokenText = summary.apr_mismatch_warning
          ? `கவனம்: அச்சிடப்பட்ட வட்டி ${apr} என்றாலும், செயலாக்கக் கட்டணம் சேர்த்த உண்மையான ஆர்பிஐ ஏபிஆர் ${summary.effective_apr_percent} சதவீதம் ஆகும்.`
          : `இந்தக் கடனின் உண்மையான ஆண்டு வட்டி விகிதம் ${summary.effective_apr_percent} சதவீதம் ஆகும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "apr_inquiry",
        is_escalation: false,
        apr_mismatch_warning: summary.apr_mismatch_warning,
        raw_query: raw,
        calculation: {
          days: kfs.tenure_months,
          ratePerDay: summary.effective_apr_percent,
          totalLateFee: summary.total_credit_cost,
          formula: `IRR(${fmtRupees(kfs.net_disbursed)}, ${fmtRupees(kfs.monthly_emi)}, ${kfs.tenure_months}m) = ${effApr}`
        },
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: summary.apr_mismatch_warning ? `⚠ APR Mismatch (${apr} vs ${effApr})` : `Verified RBI APR (${effApr})`,
        icon: summary.apr_mismatch_warning ? "fa-triangle-exclamation" : "fa-percent"
      };
    }

    // 8. Check Intent: RBI Anti-Snooping Data Privacy Protection
    const privacyKeywords = [
      "privacy", "snooping", "anti-snooping", "contacts", "call log", "call logs",
      "gallery", "photos", "phone data", "personal data", "delete data", "revoke consent",
      "app permission", "permissions",
      "സ്വകാര്യത", "കോൺടാക്റ്റുകൾ", "ഗാലറി",
      "निजता", "कॉन्टैक्ट्स", "फोटो", "गैलरी",
      "தனியுரிமை", "தொடர்புகள்", "புகைப்படம்"
    ];
    if (privacyKeywords.some(kw => (/^[a-z\s-]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      let headline = "RBI Anti-Snooping Privacy Protection";
      let displayText = "Under RBI Digital Lending Directions 2025, loan apps are strictly prohibited from accessing your mobile contacts, call logs, photos/gallery, or files. Only explicit one-time KYC/voice consent is permitted, and you can revoke consent or request data deletion via the GRO.";
      let spokenText = "Under RBI rules, the lender app cannot access your phone contacts, call logs, or gallery photos. Only explicit voice or KYC consent is allowed.";

      if (langCode === "ml") {
        headline = "RBI ഡാറ്റാ സ്വകാര്യതാ സംരക്ഷണം";
        displayText = "RBI ഡിജിറ്റൽ ലെൻഡിംഗ് നിയമപ്രകാരം നിങ്ങളുടെ ഫോണിലെ കോൺടാക്റ്റുകൾ, കോൾ ലോഗുകൾ, ഫോട്ടോകൾ, ഗാലറി എന്നിവ ശേഖരിക്കാൻ ലോൺ ആപ്പുകൾക്ക് അനുവാദമില്ല. സമ്മതം പിൻവലിക്കാനും ഡാറ്റ നീക്കം ചെയ്യാനും നിങ്ങൾക്ക് അവകാശമുണ്ട്.";
        spokenText = "ആർ ബി ഐ നിയമപ്രകാരം ലോൺ ആപ്പുകൾക്ക് നിങ്ങളുടെ ഫോൺ കോൺടാക്റ്റുകളോ കോൾ വിവരങ്ങളോ ഫോട്ടോകളോ എടുക്കാൻ അനുവാദമില്ല.";
      } else if (langCode === "hi") {
        headline = "RBI डेटा निजता सुरक्षा (एंटी-स्नूपिंग)";
        displayText = "आरबीआई डिजिटल लेंडिंग निर्देशों के अनुसार, लोन ऐप आपके फोन के कॉन्टैक्ट्स, कॉल लॉग, फोटो या गैलरी का डेटा नहीं ले सकते। आप अपनी सहमति वापस लेने और डेटा हटाने की मांग कर सकते हैं।";
        spokenText = "आरबीआई नियमों के अनुसार लोन ऐप आपके फोन कॉन्टैक्ट्स, कॉल लॉग या फोटो नहीं ले सकता।";
      } else if (langCode === "ta") {
        headline = "RBI தரவு தனியுரிமை பாதுகாப்பு";
        displayText = "ஆர்பிஐ விதிகளின்படி, கடன் செயலிகள் உங்கள் தொலைபேசி தொடர்புகள், அழைப்புப் பதிவுகள் அல்லது புகைப்படங்களை அணுகக் கூடாது. உங்கள் ஒப்புதலைத் திரும்பப் பெறவும் தரவை நீக்கவும் உரிமை உண்டு.";
        spokenText = "ஆர்பிஐ விதிகளின்படி, கடன் செயலிகள் உங்கள் தொடர்புகளையோ புகைப்படங்களையோ எடுக்க முடியாது.";
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "rbi_privacy_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "RBI Anti-Snooping Privacy",
        icon: "fa-user-lock"
      };
    }

    // 8.25 Check Intent: Authorized Recovery Agent Limits (8 AM – 7 PM Rule)
    const recoveryKeywords = [
      "recovery", "recovery agent", "collection agent", "harass", "harassment",
      "threat", "calling hours", "calling time", "late night call",
      "റിക്കവറി", "ഭീഷണി", "ഏജന്റ്",
      "रिकवरी", "धमकी", "वसूली",
      "வசூல்", "மிரட்டல்", "ஏஜென்ட்"
    ];
    if (recoveryKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const gro = (kfs && kfs.grievance_redressal_officer) || { phone: "+91 1800-419-5521" };
      const isMfi = String(kfs.loan_category || 'microfinance').toLowerCase() === 'microfinance';
      const windowEn = isMfi ? "9:00 AM and 6:00 PM (Microfinance DOR.MCS.REC.281 §91(2); 8 AM – 7 PM general)" : "8:00 AM and 7:00 PM";
      const badgeHours = isMfi ? "RBI MFI Recovery (9 AM – 6 PM)" : "RBI Fair Recovery (8 AM – 7 PM)";
      let headline = isMfi
        ? "RBI Microfinance Recovery Limits (9 AM – 6 PM Only)"
        : "RBI Recovery Agent Limits (8 AM – 7 PM Only)";
      let displayText = `Only authorized agents formally disclosed by ${kfs.lender_name} may contact you, strictly between ${windowEn}. Intimidation, public shaming, or calling contacts/family is illegal under RBI Master Directions (DOR.CRE.REC.266 / DOR.MCS.REC.281). Report abuse to GRO (${gro.phone}) or RBI Ombudsman (14448).`;
      let spokenText = isMfi
        ? `Under RBI Microfinance rules, recovery calls are strictly allowed only between 9 AM and 6 PM by authorized agents. Harassment or calling contacts is prohibited.`
        : `Under RBI rules, recovery calls are strictly allowed only between 8 AM and 7 PM by authorized agents. Harassment or calling contacts is prohibited.`;

      if (langCode === "ml") {
        headline = isMfi
          ? "റിക്കവറി ഏജന്റ് നിയമങ്ങൾ (രാവിലെ 9 – വൈകിട്ട് 6 | MFI)"
          : "റിക്കവറി ഏജന്റ് നിയമങ്ങൾ (രാവിലെ 8 – വൈകിട്ട് 7)";
        displayText = isMfi
          ? `മൈക്രോഫിനാൻസ് നിയമപ്രകാരം (DOR.MCS.REC.281 §91(2)) അംഗീകൃത റിക്കവറി ഏജന്റുമാർക്ക് രാവിലെ 9 മണി മുതൽ വൈകിട്ട് 6 മണി വരെ മാത്രമേ വിളിക്കാൻ അനുവാദമുള്ളൂ (പൊതുവായ വായ്പകൾക്ക് 8 AM–7 PM). ഭീഷണിപ്പെടുത്തലോ ബന്ധുക്കളെ വിളിക്കുന്നതോ ചട്ടവിരുദ്ധമാണ്. പരാതികൾക്ക് ${gro.phone} വിളിക്കുക.`
          : `അംഗീകൃത റിക്കവറി ഏജന്റുമാർക്ക് രാവിലെ 8 മണി മുതൽ വൈകിട്ട് 7 മണി വരെ മാത്രമേ വിളിക്കാൻ അനുവാദമുള്ളൂ. ഭീഷണിപ്പെടുത്തലോ ബന്ധുക്കളെ വിളിക്കുന്നതോ RBI ചട്ടവിരുദ്ധമാണ്. പരാതികൾക്ക് ${gro.phone} വിളിക്കുക.`;
        spokenText = isMfi
          ? "ആർ ബി ഐ മൈക്രോഫിനാൻസ് നിയമപ്രകാരം റിക്കവറി ഏജന്റുമാർക്ക് രാവിലെ ഒൻപത് മുതൽ വൈകിട്ട് ആറ് മണി വരെ മാത്രമേ ബന്ധപ്പെടാൻ കഴിയൂ. ഭീഷണികൾ അനുവദനീയമല്ല."
          : "ആർ ബി ഐ നിയമപ്രകാരം റിക്കവറി ഏജന്റുമാർക്ക് രാവിലെ എട്ട് മുതൽ വൈകിട്ട് ഏഴ് മണി വരെ മാത്രമേ ബന്ധപ്പെടാൻ കഴിയൂ. ഭീഷണികൾ അനുവദനീയമല്ല.";
      } else if (langCode === "hi") {
        headline = isMfi
          ? "माइक्रोफाइनेंस रिकवरी नियम (सुबह 9 से शाम 6 बजे तक)"
          : "रिकवरी एजेंट नियम (सुबह 8 से शाम 7 बजे तक)";
        displayText = isMfi
          ? `RBI माइक्रोफाइनेंस निर्देश (DOR.MCS.REC.281 §91(2)) के तहत अधिकृत एजेंट केवल सुबह 9:00 बजे से शाम 6:00 बजे के बीच ही कॉल कर सकते हैं (सामान्य ऋण 8 AM–7 PM)। धमकी या परिवार को कॉल करना अवैध है। शिकायत: ${gro.phone} या 14448।`
          : `केवल अधिकृत रिकवरी एजेंट ही सुबह 8:00 बजे से शाम 7:00 बजे के बीच संपर्क कर सकते हैं। धमकी, अभद्रता या परिवार/कॉन्टैक्ट्स को कॉल करना आरबीआई नियमों के विरुद्ध है। शिकायत के लिए ${gro.phone} या 14448 पर कॉल करें।`;
        spokenText = isMfi
          ? "आरबीआई माइक्रोफाइनेंस नियमों के अनुसार रिकवरी एजेंट केवल सुबह नौ से शाम छह बजे के बीच ही कॉल कर सकते हैं और किसी भी तरह की धमकी अवैध है।"
          : "आरबीआई नियमों के अनुसार रिकवरी एजेंट केवल सुबह आठ से शाम सात बजे के बीच ही कॉल कर सकते हैं और किसी भी तरह की धमकी अवैध है।";
      } else if (langCode === "ta") {
        headline = isMfi
          ? "நுண்கடன் வசூல் முகவர் விதிகள் (காலை 9 – மாலை 6)"
          : "வசூல் முகவர் விதிமுறைகள் (காலை 8 – மாலை 7)";
        displayText = isMfi
          ? `ஆர்பிஐ நுண்கடன் விதிப்படி (DOR.MCS.REC.281 §91(2)) அங்கீகரிக்கப்பட்ட முகவர்கள் காலை 9:00 மணி முதல் மாலை 6:00 மணி வரை மட்டுமே அழைக்கலாம் (பொது கடன் 8 AM–7 PM). மிரட்டல் சட்டவிரோதமானது. புகாருக்கு ${gro.phone} அழைக்கவும்.`
          : `அங்கீகரிக்கப்பட்ட வசூல் முகவர்கள் காலை 8:00 மணி முதல் மாலை 7:00 மணி வரை மட்டுமே தொடர்பு கொள்ளலாம். மிரட்டல் அல்லது குடும்பத்தினரை அழைப்பது ஆர்பிஐ விதிமீறலாகும். புகாருக்கு ${gro.phone} அழைக்கவும்.`;
        spokenText = isMfi
          ? "ஆர்பிஐ நுண்கடன் விதிகளின்படி வசூல் முகவர்கள் காலை ஒன்பது மணி முதல் மாலை ஆறு மணி வரை மட்டுமே அழைக்க முடியும். மிரட்டல் தடைசெய்யப்பட்டுள்ளது."
          : "ஆர்பிஐ விதிகளின்படி வசூல் முகவர்கள் காலை எட்டு மணி முதல் மாலை ஏழு மணி வரை மட்டுமே அழைக்க முடியும். மிரட்டல் தடைசெய்யப்பட்டுள்ளது.";
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "recovery_agent_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: badgeHours,
        icon: "fa-gavel"
      };
    }

    // 8.5 Check Intent: Credit Bureau (CIBIL / CIC) Reporting
    const cibilKeywords = [
      "cibil", "credit score", "credit bureau", "credit report", "experian", "equifax", "crif", "credit history",
      "സിബിൽ", "ക്രെഡിറ്റ് സ്കോർ",
      "सिबिल", "क्रेडिट स्कोर",
      "சிபில்", "கிரெடிட் ஸ்கோர்"
    ];
    if (cibilKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const emiFmt = fmtRupees(kfs.monthly_emi);
      const lateFmt = fmtRupees(kfs.late_fee_per_day);
      let headline = "Credit Bureau Reporting (CIBIL / CIC Rules)";
      let displayText = `Your repayment history is reported to RBI-licensed Credit Information Companies (CIBIL, Experian, Equifax, CRIF). Paying your ${emiFmt} EMI on time improves your credit score, whereas missed or delayed EMIs incur ${lateFmt}/day penal charges and negatively impact your CIBIL score.`;
      let spokenText = `Your monthly EMI payments of ${kfs.monthly_emi} rupees are reported to CIBIL and other credit bureaus. Paying on time builds your credit score, while delays reduce it.`;

      if (langCode === "ml") {
        headline = "ക്രെഡിറ്റ് ബ്യൂറോ റിപ്പോർട്ടിംഗ് (CIBIL / CIC)";
        displayText = `നിങ്ങളുടെ തിരിച്ചടവ് വിവരങ്ങൾ CIBIL ഉൾപ്പെടെയുള്ള RBI അംഗീകൃത ക്രെഡിറ്റ് ബ്യൂറോകളിൽ റിപ്പോർട്ട് ചെയ്യപ്പെടും. കൃത്യസമയത്ത് ${emiFmt} EMI അടയ്ക്കുന്നത് ക്രെഡിറ്റ് സ്കോർ ഉയർത്തും; വൈകിയാൽ പിഴയും സിബിൽ സ്കോർ കുറയാനും കാരണമാകും.`;
        spokenText = "നിങ്ങളുടെ തവണ അടവുകൾ സിബിൽ പോലുള്ള ക്രെഡിറ്റ് ബ്യൂറോകളിൽ രേഖപ്പെടുത്തും. കൃത്യമായി അടയ്ക്കുന്നത് സ്കോർ കൂട്ടും.";
      } else if (langCode === "hi") {
        headline = "क्रेडिट ब्यूरो रिपोर्टिंग (CIBIL / CIC नियम)";
        displayText = `आपके लोन भुगतान का रिकॉर्ड CIBIL और अन्य आरबीआई मान्यता प्राप्त क्रेडिट ब्यूरो को भेजा जाता है। समय पर ${emiFmt} की किस्त चुकाने से सिबिल स्कोर बढ़ता है, और देरी से ${lateFmt}/दिन शुल्क के साथ स्कोर कम होता है।`;
        spokenText = "आपकी किस्त भुगतान का रिकॉर्ड सिबिल को भेजा जाता है। समय पर भुगतान से आपका सिबिल स्कोर बढ़ता है।";
      } else if (langCode === "ta") {
        headline = "கிரெடிட் பீரோ தகவல் (CIBIL / CIC விதிகள்)";
        displayText = `உங்கள் கடன் திருப்பிச் செலுத்தல் விவரம் CIBIL மற்றும் ஆர்பிஐ அங்கீகரிக்கப்பட்ட கடன் தகவல் நிறுவனங்களுக்கு அனுப்பப்படும். சரியான நேரத்தில் ${emiFmt} தவணை செலுத்தினால் சிபில் மதிப்பெண் உயரும்; தாமதம் செய்தால் குறையும்.`;
        spokenText = "உங்கள் மாதத் தவணை பதிவுகள் சிபில் நிறுவனத்திற்கு அனுப்பப்படும். சரியான நேரத்தில் செலுத்தினால் மதிப்பெண் உயரும்.";
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "cibil_reporting_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "RBI Credit Bureau (CIBIL/CIC)",
        icon: "fa-chart-line"
      };
    }

    // 8.75 Check Intent: 50% FOIR Debt-Burden Inquiry
    const foirKeywords = [
      "foir", "debt burden", "debt to income", "income limit", "affordability",
      "വരുമാനം", "കടഭാരം",
      "आय सीमा", "कर्ज बोझ",
      "வருமானம்", "கடன் சுமை"
    ];
    if (foirKeywords.some(kw => (/^[a-z\s-]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      const foir = calcFoir(kfs);
      const cap = foir.rbi_foir_cap_percent;
      const pctText = foir.foir_percent !== null ? `${foir.foir_percent}%` : 'N/A';
      let headline = foir.exceeds_50_percent
        ? `50% FOIR Debt-Burden Alert (${pctText})`
        : `FOIR Debt-Burden Check: ${pctText} (Within ${cap}% Limit)`;
      let displayText = `Total monthly EMIs (${fmtRupees(foir.total_monthly_obligations)}/mo) against declared household income (${fmtRupees(foir.declared_monthly_income)}/mo) equal ${pctText}. Under RBI responsible lending rules, FOIR should stay at or below ${cap}%.`;
      let spokenText = foir.exceeds_50_percent
        ? `Caution: Your total EMI burden is ${foir.foir_percent} percent of declared income, which exceeds the 50 percent RBI debt limit.`
        : `Your debt burden FOIR is ${foir.foir_percent} percent of declared income, safely within the 50 percent RBI limit.`;

      if (langCode === "ml") {
        headline = foir.exceeds_50_percent
          ? `50% FOIR കടഭാര മുന്നറിയിപ്പ് (${pctText})`
          : `FOIR കടഭാര പരിശോധന: ${pctText} (പരിധിക്കുള്ളിൽ)`;
        displayText = `പ്രഖ്യാപിത മാസ വരുമാനത്തിന്റെ (${fmtRupees(foir.declared_monthly_income)}) ${pctText} ആണ് ആകെ EMI (${fmtRupees(foir.total_monthly_obligations)}). RBI ചട്ടപ്രകാരം ഇത് ${cap}%-ൽ കൂടരുത്.`;
        spokenText = `നിങ്ങളുടെ പ്രതിമാസ തിരിച്ചടവ് വരുമാനത്തിന്റെ ${foir.foir_percent} ശതമാനമാണ്. ആർ ബി ഐ പരിധി അൻപത് ശതമാനമാണ്.`;
      } else if (langCode === "hi") {
        headline = foir.exceeds_50_percent
          ? `50% FOIR कर्ज बोझ चेतावनी (${pctText})`
          : `FOIR कर्ज अनुपात: ${pctText} (50% सीमा के भीतर)`;
        displayText = `घोषित मासिक आय (${fmtRupees(foir.declared_monthly_income)}) पर कुल मासिक किस्त (${fmtRupees(foir.total_monthly_obligations)}) का अनुपात ${pctText} है। आरबीआई नियमों के तहत यह ${cap}% से अधिक नहीं होना चाहिए।`;
        spokenText = `आपकी कुल किस्त घोषित आय का ${foir.foir_percent} प्रतिशत है। आरबीआई की सीमा 50 प्रतिशत है।`;
      } else if (langCode === "ta") {
        headline = foir.exceeds_50_percent
          ? `50% FOIR கடன் சுமை எச்சரிக்கை (${pctText})`
          : `FOIR கடன் விகிதம்: ${pctText} (50% வரம்பிற்குள்)`;
        displayText = `மாத வருமானத்தில் (${fmtRupees(foir.declared_monthly_income)}) மொத்த மாதத் தவணை (${fmtRupees(foir.total_monthly_obligations)}) ${pctText} ஆகும். ஆர்பிஐ விதிப்படி இது ${cap}%-க்கு மிகாமல் இருக்க வேண்டும்.`;
        spokenText = `உங்கள் மாதத் தவணை வருமானத்தில் ${foir.foir_percent} சதவீதமாக உள்ளது. ஆர்பிஐ வரம்பு 50 சதவீதம் ஆகும்.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "foir_debt_burden_inquiry",
        is_escalation: false,
        raw_query: raw,
        foir: foir,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: foir.exceeds_50_percent ? `⚠ FOIR Alert (${pctText} > 50%)` : `FOIR OK (${pctText} <= 50%)`,
        icon: "fa-scale-balanced"
      };
    }

    // 8.9 Check Intent: Monthly EMI & Total Repayable / Total Interest
    const emiTotalKeywords = [
      "total repay", "total repayable", "total payable", "total amount", "total paid",
      "how much i pay", "how much will i pay", "how much do i pay", "total interest",
      "after interest", "total cost", "with interest",
      "monthly emi", "emi", "tenure", "how many months", "installment",
      "പ്രതിമാസ തവണ", "ആകെ തിരിച്ചടവ്", "ആകെ തുക", "ആകെ പലിശ", "കാലാവധി", "തവണ",
      "मासिक किस्त", "ईएमआई", "कुल भुगतान", "कुल राशि", "कुल ब्याज", "कितने महीने",
      "மாதத் தவணை", "மொத்த தொகை", "மொத்த வட்டி", "திருப்பிச் செலுத்த", "எத்தனை மாதம்"
    ];
    if (emiTotalKeywords.some(kw => (/^[a-z\s]+$/.test(kw) ? matchKeyword(query, kw) : query.includes(kw)))) {
      return buildTotalRepayableResponse(raw, langCode, kfs);
    }

    // 9. Out-of-Scope Escalation Handler
    return buildEscalationResponse(raw, langCode);
  }

  function buildTotalRepayableResponse(raw, langCode, kfs) {
    const summary = calcSummary(kfs);
    const emiFmt = fmtRupees(kfs.monthly_emi);
    const loanFmt = fmtRupees(kfs.loan_amount);
    const netFmt = fmtRupees(kfs.net_disbursed);
    const feeFmt = fmtRupees(kfs.processing_fee);
    const totalFmt = fmtRupees(summary.total_repayable);
    const intFmt = fmtRupees(summary.total_interest);
    const costFmt = fmtRupees(summary.total_credit_cost);
    const isRadhikaDefault = kfs.loan_amount === 50000 && kfs.processing_fee === 3000 &&
      kfs.net_disbursed === 47000 && kfs.monthly_emi === 4600 && kfs.tenure_months === 12;

    let headline = `Total Repayable: ${totalFmt} | Total Interest: ${intFmt}`;
    let displayText = `You pay ${emiFmt} every month for ${kfs.tenure_months} months. Total Repayable: ${totalFmt} (${kfs.tenure_months} × ${emiFmt} = ${totalFmt}). Total Interest: ${intFmt} (${totalFmt} − ${loanFmt} = ${intFmt}). Total Cost of Credit including ${feeFmt} processing fee: ${costFmt} (${totalFmt} − ${netFmt} = ${costFmt}).`;
    let spokenText = `Your monthly EMI is ${kfs.monthly_emi} rupees for ${kfs.tenure_months} months, making total repayable ${summary.total_repayable} rupees. Total interest is ${summary.total_interest} rupees, and total credit cost including the ${kfs.processing_fee} rupees processing fee is ${summary.total_credit_cost} rupees.`;

    if (langCode === "ml") {
      headline = `ആകെ തിരിച്ചടവ്: ${totalFmt} | ആകെ പലിശ: ${intFmt}`;
      displayText = `${kfs.tenure_months} മാസത്തേക്ക് പ്രതിമാസം ${emiFmt} വീതം ആകെ തിരിച്ചടയ്‌ക്കേണ്ട തുക ${totalFmt} (${kfs.tenure_months} × ${emiFmt} = ${totalFmt}). ആകെ പലിശ: ${intFmt} (${totalFmt} − ${loanFmt} = ${intFmt}). ${feeFmt} പ്രോസസ്സിംഗ് ഫീസ് ഉൾപ്പെടെ ആകെ വായ്പാ ചെലവ്: ${costFmt} (${totalFmt} − ${netFmt} = ${costFmt}).`;
      spokenText = isRadhikaDefault
        ? "പന്ത്രണ്ട് മാസത്തെ പ്രതിമാസ തവണ നാലായിരത്തി അറുന്നൂറ് രൂപ വീതം ആകെ തിരിച്ചടവ് അൻപത്തയ്യായിരത്തി ഇരുനൂറ് രൂപയാണ്. ഇതിൽ ആകെ പലിശ അയ്യായിരത്തി ഇരുനൂറ് രൂപയും, മൂവായിരം രൂപ പ്രോസസ്സിംഗ് ഫീസ് ഉൾപ്പെടെ ആകെ വായ്പാ ചെലവ് എണ്ണായിരത്തി ഇരുനൂറ് രൂപയുമാണ്."
        : `${kfs.tenure_months} മാസത്തേക്ക് ആകെ തിരിച്ചടവ് ${summary.total_repayable} രൂപയാണ്. ആകെ പലിശ ${summary.total_interest} രൂപയും, ഫീസ് ഉൾപ്പെടെ ആകെ ചെലവ് ${summary.total_credit_cost} രൂപയുമാണ്.`;
    } else if (langCode === "hi") {
      headline = `कुल भुगतान: ${totalFmt} | कुल ब्याज: ${intFmt}`;
      displayText = `${kfs.tenure_months} महीनों तक प्रति माह ${emiFmt} के हिसाब से कुल भुगतान ${totalFmt} (${kfs.tenure_months} × ${emiFmt} = ${totalFmt}) है। कुल ब्याज: ${intFmt} (${totalFmt} − ${loanFmt} = ${intFmt})। ${feeFmt} प्रोसेसिंग फीस सहित कुल ऋण लागत: ${costFmt} (${totalFmt} − ${netFmt} = ${costFmt})।`;
      spokenText = `आपकी मासिक किस्त ${kfs.monthly_emi} रुपये है और ${kfs.tenure_months} महीनों में कुल ${summary.total_repayable} रुपये चुकाने होंगे। कुल ब्याज ${summary.total_interest} रुपये और ${kfs.processing_fee} रुपये फीस सहित कुल ऋण लागत ${summary.total_credit_cost} रुपये है।`;
    } else if (langCode === "ta") {
      headline = `மொத்தத் தொகை: ${totalFmt} | மொத்த வட்டி: ${intFmt}`;
      displayText = `${kfs.tenure_months} மாதங்களுக்கு மாதம் ${emiFmt} வீதம் மொத்த திருப்பிச் செலுத்தும் தொகை ${totalFmt} (${kfs.tenure_months} × ${emiFmt} = ${totalFmt}). மொத்த வட்டி: ${intFmt} (${totalFmt} − ${loanFmt} = ${intFmt}). ${feeFmt} செயலாக்கக் கட்டணம் உட்பட மொத்த கடன் செலவு: ${costFmt} (${totalFmt} − ${netFmt} = ${costFmt}).`;
      spokenText = isRadhikaDefault
        ? "பன்னிரண்டு மாதங்களுக்கு மாதத் தவணை நான்காயிரத்து அறுநூறு ரூபாய் வீதம் மொத்த திருப்பிச் செலுத்தும் தொகை ஐம்பத்தைந்தாயிரத்து இருநூறு ரூபாய். இதில் மொத்த வட்டி ஐயாயிரத்து இருநூறு ரூபாய், மூவாயிரம் ரூபாய் செயலாக்கக் கட்டணம் உட்பட மொத்த கடன் செலவு எட்டாயிரத்து இருநூறு ரூபாய் ஆகும்."
        : `${kfs.tenure_months} மாதங்களுக்கு மொத்த திருப்பிச் செலுத்தும் தொகை ${summary.total_repayable} ரூபாய். மொத்த வட்டி ${summary.total_interest} ரூபாய் மற்றும் கட்டணம் உட்பட மொத்த செலவு ${summary.total_credit_cost} ரூபாய் ஆகும்.`;
    }

    return {
      handler: "APPROVED_FAQ_LOOKUP",
      matched_intent: "emi_total_repayable_inquiry",
      is_escalation: false,
      raw_query: raw,
      calculation: {
        days: kfs.tenure_months,
        ratePerDay: kfs.monthly_emi,
        totalLateFee: summary.total_repayable,
        total_repayable: summary.total_repayable,
        total_interest: summary.total_interest,
        total_credit_cost: summary.total_credit_cost,
        formula: summary.total_repayable_formula
      },
      headline: headline,
      display_text: displayText,
      spoken_text: spokenText,
      badge: `Deterministic Total Cost (${kfs.tenure_months} Months)`,
      icon: "fa-calendar-check"
    };
  }

  function buildEscalationResponse(raw, langCode) {
    let escTitle = "Routed to a Human Loan Officer";
    let escDesc = "This inquiry is outside verified automated KFS facts. A relationship manager will contact you. Your loan progress is not blocked.";
    let spokenEsc = "We have routed this question to a human loan officer. Your loan progress continues safely.";

    if (langCode === "ml") {
      escTitle = "ഹ്യൂമൻ ലോൺ ഓഫീസറിലേക്ക് കൈമാറുന്നു";
      escDesc = "ഈ ചോദ്യത്തിന് നിങ്ങളെ സഹായിക്കാൻ ലോൺ ഓഫീസർ നേരിട്ട് വിളിക്കുന്നതാണ്. വായ്പാ വിതരണ നടപടികൾ സുഗമമായി തുടരും.";
      spokenEsc = "ഈ ചോദ്യത്തിന് മറുപടി നൽകാൻ ഒരു ഹ്യൂമൻ ലോൺ ഓഫീസറെ ചുമതലപ്പെടുത്തിയിട്ടുണ്ട്. വായ്പാ നടപടികൾ തടസ്സമില്ലാതെ തുടരാവുന്നതാണ്.";
    } else if (langCode === "hi") {
      escTitle = "ऋण अधिकारी को स्थानांतरित किया गया";
      escDesc = "इस विशेष अनुरोध के लिए बैंक अधिकारी आपसे संपर्क करेंगे। लोन प्रक्रिया जारी रहेगी।";
      spokenEsc = "इस प्रश्न के लिए ऋण अधिकारी को सूचित कर दिया गया है। आपकी लोन प्रक्रिया जारी रहेगी।";
    } else if (langCode === "ta") {
      escTitle = "கடன் அதிகாரிக்கு மாற்றப்பட்டது";
      escDesc = "இந்தக் கேள்விக்கு விளக்கம் அளிக்க கடன் அதிகாரி உங்களை தொடர்புகொள்வார். கடன் பணி தொடரும்.";
      spokenEsc = "இந்தக் கேள்விக்கு பதிலளிக்க கடன் அதிகாரி நியமிக்கப்பட்டுள்ளார். கடன் பணி தொடர்ந்து நடைபெறும்.";
    }

    return {
      handler: "OUT_OF_SCOPE_ESCALATION",
      matched_intent: "out_of_scope_query",
      is_escalation: true,
      raw_query: raw,
      headline: escTitle,
      display_text: escDesc,
      spoken_text: spokenEsc,
      badge: "Non-blocking Human Route (Zero AI Guessing)",
      icon: "fa-user-tie"
    };
  }

  const exported = {
    processQuery: processQuery,
    extractDays: extractDays,
    extractAllSpokenAmounts: extractAllSpokenAmounts,
    parseSpokenAmount: parseSpokenAmount,
    parseTeachBackSummary: parseTeachBackSummary,
    ML_DAY_WORDS: ML_DAY_WORDS,
    ML_FEE_WORDS: ML_FEE_WORDS,
    TA_DAY_WORDS: TA_DAY_WORDS,
    TA_FEE_WORDS: TA_FEE_WORDS
  };

  if (typeof window !== 'undefined') {
    window.QAEngine = exported;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
