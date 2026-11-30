/**
 * KFS Vaani - Deterministic Rule-Based Intent & Keyword Matching Engine
 * Strict Rule: No LLM in Q&A. Zero hallucination.
 * Operates purely on deterministic regex, keyword dictionaries, and exact lender data.
 * All Malayalam spoken responses use exact Malayalam words for numbers
 * while preserving visual card digits.
 */

const QAEngine = (function() {
  
  // Word to number mappings for vernacular number extraction
  const WORD_NUMBER_MAP = {
    // English
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "week": 7, "a week": 7,
    // Malayalam
    "ഒന്ന്": 1, "ഒരു": 1, "രണ്ട്": 2, "മൂന്ന്": 3, "നാല്": 4, "അഞ്ച്": 5, "ആറ്": 6, "ഏഴ്": 7, "എട്ട്": 8, "ഒമ്പത്": 9, "പത്ത്": 10,
    "ഒരാഴ്ച": 7, "രണ്ടാഴ്ച": 14,
    // Hindi
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "छह": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10,
    "एक हफ्ता": 7,
    // Tamil
    "ஒன்று": 1, "இரண்டு": 2, "மூன்று": 3, "நான்கு": 4, "ஐந்து": 5, "ஆறு": 6, "ஏழு": 7, "எட்டு": 8, "ஒன்பது": 9, "பத்து": 10,
    "ஒரு வாரம்": 7
  };

  // Malayalam day words mapping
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
    14: "പതിനാല്"
  };

  // Malayalam rupee amount words mapping for common late fees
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

  // Tamil day words mapping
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
    14: "பதினான்கு"
  };

  // Tamil rupee amount words mapping for common late fees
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

  /**
   * Helper to convert days and total fee to clean Malayalam words
   */
  function formatMalayalamLateFeeWords(days, totalFee) {
    const dayWord = ML_DAY_WORDS[days] || `${days}`;
    const feeWord = ML_FEE_WORDS[totalFee] || `${totalFee} രൂപ`;
    return {
      dayWord: dayWord,
      feeWord: feeWord
    };
  }

  /**
   * Extract number of late days from input text
   */
  function extractDays(text) {
    if (!text) return 3; // sensible default for generic "late fee" question
    
    // Check for digit regex (e.g., "3 days", "5", "10")
    const digitMatch = text.match(/(\d+)/);
    if (digitMatch) {
      const val = parseInt(digitMatch[1], 10);
      if (val > 0 && val <= 365) return val;
    }

    // Check vernacular word numbers
    const lower = text.toLowerCase();
    for (const [word, val] of Object.entries(WORD_NUMBER_MAP)) {
      if (lower.includes(word)) {
        return val;
      }
    }

    return 3; // default sample scenario
  }

  /**
   * Main Intent Classifier and Response Generator
   * @param {string} userQuery
   * @param {string} langCode ("en", "ml", "hi", "ta")
   * @returns {Object} Deterministic response object
   */
  function processQuery(userQuery, langCode = "en") {
    const raw = (userQuery || "").trim();
    const query = raw.toLowerCase();

    // 1. Check Intent: Late Payment Fee Calculator
    const lateKeywords = [
      "late", "delay", "fine", "overdue", "extra", "penalty", "days late",
      // Malayalam
      "വൈകി", "വൈകിയാൽ", "പിഴ", "ദിവസം", "വൈകുന്നത്", "താമസം",
      // Hindi
      "लेट", "विलंब", "देरी", "पेनाल्टी", "अतिरिक्त", "जुर्माना", "दिन",
      // Tamil
      "தாமதம்", "தாமதமானால்", "அபராதம்", "நாட்கள்", "கூடுதல் கட்டணம்"
    ];

    const hasLateKeyword = lateKeywords.some(kw => query.includes(kw));

    if (hasLateKeyword) {
      const days = extractDays(query);
      const calc = window.calculateLateFee(days);
      
      let spokenText = "";
      let displayText = "";
      let headline = "";

      if (langCode === "ml") {
        const mlWords = formatMalayalamLateFeeWords(days, calc.totalLateFee);
        headline = `${days} ദിവസം വൈകിയാൽ അധിക ഫീസ്: ${window.formatRupees(calc.totalLateFee)}`;
        displayText = `പ്രതിദിന പിഴ ₹150 വീതം ${days} ദിവസത്തേക്ക് ₹${calc.totalLateFee.toLocaleString('en-IN')} (ഫോർമുല: ${days} × ₹150 = ₹${calc.totalLateFee.toLocaleString('en-IN')}).`;
        // Strictly Malayalam words for spoken audio
        spokenText = `നിങ്ങൾ ${mlWords.dayWord} ദിവസം വൈകിയാൽ, ദിവസേന നൂറ്റമ്പത് രൂപ വീതം ആകെ ${mlWords.feeWord} അധികമായി നൽകേണ്ടി വരും.`;
      } else if (langCode === "hi") {
        headline = `${days} दिन लेट होने पर अतिरिक्त शुल्क: ${window.formatRupees(calc.totalLateFee)}`;
        displayText = `प्रतिदिन ₹150 की दर से ${days} दिनों का कुल विलंब शुल्क ₹${calc.totalLateFee.toLocaleString('en-IN')} होगा (फॉर्मूला: ${days} × ₹150 = ₹${calc.totalLateFee.toLocaleString('en-IN')}).`;
        spokenText = `यदि आपकी किस्त ${days} दिन लेट होती है, तो प्रतिदिन एक सौ पचास रुपये के हिसाब से कुल ${calc.totalLateFee} रुपये अतिरिक्त शुल्क लगेगा।`;
      } else if (langCode === "ta") {
        const taDayWord = TA_DAY_WORDS[days] || `${days}`;
        const taFeeWord = TA_FEE_WORDS[calc.totalLateFee] || `${calc.totalLateFee} ரூபாய்`;
        headline = `${days} நாட்கள் தாமதமானால் அபராதம்: ${window.formatRupees(calc.totalLateFee)}`;
        displayText = `ஒரு நாளைக்கு ₹150 வீதம் ${days} நாட்களுக்கு மொத்தம் ₹${calc.totalLateFee.toLocaleString('en-IN')} அபராதம் (சூத்திரம்: ${days} × ₹150 = ₹${calc.totalLateFee.toLocaleString('en-IN')}).`;
        spokenText = `நீங்கள் ${taDayWord} நாட்கள் தாமதமாக செலுத்தினால், தினமும் நூற்று ஐம்பது ரூபாய் வீதம் மொத்தம் ${taFeeWord} கூடுதல் கட்டணம் செலுத்த வேண்டும்.`;
      } else {
        // English
        headline = `Late Fee for ${days} Days: ${window.formatRupees(calc.totalLateFee)}`;
        displayText = `At ${window.formatRupees(LENDER_KFS_DATA.late_fee_per_day)}/day, delaying by ${days} days adds ${window.formatRupees(calc.totalLateFee)} (${calc.formula}).`;
        spokenText = `If your EMI is ${days} days late, the late fee is ${calc.totalLateFee} rupees, calculated as ${days} days times one hundred and fifty rupees per day.`;
      }

      return {
        handler: "LATE_PAYMENT_CALCULATOR",
        matched_intent: "late_fee_calculation",
        is_escalation: false,
        raw_query: raw,
        extracted_days: days,
        calculation: calc,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "Deterministic Math (days × ₹150)",
        icon: "fa-calculator"
      };
    }

    // 2. Check Intent: Early Closure / Foreclosure Charge (₹0)
    const foreclosureKeywords = [
      "early", "close", "closure", "foreclos", "prepay", "settle loan", "finish early",
      // Malayalam
      "നേരത്തെ", "അടച്ചു", "തീർത്താൽ", "അടച്ചുതീർക്ക", "മുൻകൂട്ടി", "ക്ലോസ്",
      // Hindi
      "पहले", "बंद", "समय से पहले", "जल्दी", "फोरक्लोजर", "प्रीपेमेंट",
      // Tamil
      "முன்கூட்டியே", "முடிக்க", "அடைத்தால்", "முன்கூட்டிய", "குளோஸ்"
    ];

    if (foreclosureKeywords.some(kw => query.includes(kw))) {
      let headline = "";
      let displayText = "";
      let spokenText = "";

      if (langCode === "ml") {
        headline = "മുൻകൂട്ടി അടച്ചുതീർക്കൽ ചാർജ്: ₹0 (പൂർണ്ണമായും സൗജന്യം)";
        displayText = "ഈ വായ്പ കാലാവധിക്ക് മുൻപ് എപ്പോൾ വേണമെങ്കിലും അധിക ചാർജുകൾ ഇല്ലാതെ പൂർണ്ണമായി അടച്ചുതീർക്കാം. ഫോർക്ലോഷർ ചാർജ് പൂജ്യമാണ് (₹0).";
        spokenText = "വായ്പ മുൻകൂട്ടി അടച്ചുതീർക്കുന്നതിന് യാതൊരുവിധ പിഴയോ ഫീസോ ഇല്ല. ഫോർക്ലോഷർ ചാർജ് പൂജ്യം രൂപയാണ്.";
      } else if (langCode === "hi") {
        headline = "समय पूर्व बंद करने का शुल्क: ₹0 (शून्य)";
        displayText = "आप इस लोन को कभी भी बिना किसी अतिरिक्त शुल्क के समय से पहले बंद कर सकते हैं। फोरक्लोजर शुल्क ₹0 है।";
        spokenText = "लोन को समय से पहले बंद करने पर कोई पेनल्टी नहीं है। फोरक्लोजर चार्ज बिल्कुल शून्य रुपये है।";
      } else if (langCode === "ta") {
        headline = "முன்கூட்டியே கடனை முடிக்க கட்டணம்: ₹0";
        displayText = "எந்தவித கூடுதல் கட்டணமும் இன்றி நீங்கள் எப்போது வேண்டுமானாலும் கடனை முழுமையாக அடைக்கலாம். இதற்கான கட்டணம் பூஜ்ஜியம் (₹0).";
        spokenText = "கடனை முன்கூட்டியே அடைக்க எந்தக் கட்டணமும் இல்லை. இதற்கான கட்டணம் பூஜ்ஜியம் ரூபாய் ஆகும்.";
      } else {
        headline = "Pre-closure / Foreclosure Charge: ₹0 (Free)";
        displayText = "You can close or prepay your loan at any time with ZERO pre-closure penalty. Foreclosure charge is strictly ₹0 as per RBI guidelines.";
        spokenText = "There is zero foreclosure fee. You can close or prepay your loan at any time with no prepayment penalty.";
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "foreclosure_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "Verified KFS Term (Charge: ₹0)",
        icon: "fa-lock-open"
      };
    }

    // 3. Check Intent: Cooling-Off Period (3 Days)
    const coolingKeywords = [
      "cool", "cooling", "cancel", "return", "exit loan", "walk out",
      // Malayalam
      "കൂളിംഗ്", "റദ്ദാക്ക", "റദ്ദാക്കാൻ", "തിരികെ", "ക്യാൻസൽ", "കാലാവധി",
      // Hindi
      "कूलिंग", "रद्द", "वापस", "कैंसिल", "छोड़ना",
      // Tamil
      "கூலிங்", "ரத்து", "திரும்ப", "கைவிட", "கால அவகாசம்"
    ];

    if (coolingKeywords.some(kw => query.includes(kw))) {
      let headline = "";
      let displayText = "";
      let spokenText = "";

      if (langCode === "ml") {
        headline = `കൂളിംഗ്-ഓഫ് കാലാവധി: ${LENDER_KFS_DATA.cooling_off_days} ദിവസം`;
        displayText = `പണം ലഭിച്ച് ${LENDER_KFS_DATA.cooling_off_days} ദിവസത്തിനുള്ളിൽ വായ്പ വേണ്ടെന്നുവെക്കാം. മുതലും ആനുപാതിക പലിശയും തിരിച്ചടച്ചാൽ യാതൊരു പിഴയും ഇല്ലാതെ വായ്പ റദ്ദാക്കാം.`;
        spokenText = `നിങ്ങൾക്ക് മൂന്ന് ദിവസത്തെ കൂളിംഗ് ഓഫ് കാലാവധിയുണ്ട്. ഈ മൂന്ന് ദിവസത്തിനുള്ളിൽ പൂജ്യം രൂപ പിഴയോടെ വായ്പ ഒഴിവാക്കാം.`;
      } else if (langCode === "hi") {
        headline = `कूलिंग-ऑफ अवधि: ${LENDER_KFS_DATA.cooling_off_days} दिन`;
        displayText = `लोन वितरण के बाद ${LENDER_KFS_DATA.cooling_off_days} दिनों के भीतर आप बिना किसी पेनल्टी के मूलधन वापस करके लोन रद्द कर सकते हैं।`;
        spokenText = `आपको तीन दिन की कूलिंग-ऑफ अवधि मिलती है, जिसमें आप बिना किसी पेनल्टी के लोन से बाहर निकल सकते हैं।`;
      } else if (langCode === "ta") {
        headline = `கூலிங்-ஆஃப் அவகாசம்: ${LENDER_KFS_DATA.cooling_off_days} நாட்கள்`;
        displayText = `கடன் பெற்ற ${LENDER_KFS_DATA.cooling_off_days} நாட்களுக்குள் எந்தவித அபராதமும் இன்றி நீங்கள் கடனைத் திருப்பிச் செலுத்தி ரத்து செய்துகொள்ளலாம்.`;
        spokenText = `உங்களுக்கு மூன்று நாட்கள் கூலிங்-ஆஃப் அவகாசம் உள்ளது. இந்த மூன்று நாட்களில் அபராதமின்றி கடனை ரத்து செய்யலாம்.`;
      } else {
        headline = `Cooling-Off Period: ${LENDER_KFS_DATA.cooling_off_days} Calendar Days`;
        displayText = `You have an explicit ${LENDER_KFS_DATA.cooling_off_days}-day cooling-off window. You can exit the loan without any prepayment charges by returning the disbursed principal.`;
        spokenText = `You have a three-day cooling-off period. Within three days of disbursal, you can exit the loan without any penalty.`;
      }

      return {
        handler: "APPROVED_FAQ_LOOKUP",
        matched_intent: "cooling_off_inquiry",
        is_escalation: false,
        raw_query: raw,
        headline: headline,
        display_text: displayText,
        spoken_text: spokenText,
        badge: "Verified KFS Term (3 Days Window)",
        icon: "fa-shield-halved"
      };
    }

    // 4. Check Intent: Processing Fee / Net Disbursed Inquiry
    const feeKeywords = [
      "processing fee", "cut", "deduct", "in hand", "bank transfer", "net disburs",
      // Malayalam
      "പ്രോസസ്സിംഗ്", "ഫീസ്", "കുറയ്ക്കുന്നത്", "കൈയിൽ", "ബാങ്കിൽ എത്തുന്ന",
      // Hindi
      "प्रोसेसिंग", "फीस", "कटौती", "खाते में",
      // Tamil
      "செயலாக்கம்", "கட்டணம்", "கழித்து", "கணக்கில் வரும்"
    ];

    if (feeKeywords.some(kw => query.includes(kw))) {
      let headline = `Processing Fee: ${window.formatRupees(LENDER_KFS_DATA.processing_fee)} | Net Disbursed: ${window.formatRupees(LENDER_KFS_DATA.net_disbursed)}`;
      let displayText = `From total loan ${window.formatRupees(LENDER_KFS_DATA.loan_amount)}, ${window.formatRupees(LENDER_KFS_DATA.processing_fee)} is deducted upfront. Exact cash credited is ${window.formatRupees(LENDER_KFS_DATA.net_disbursed)}.`;
      let spokenText = `Out of fifty thousand rupees loan, three thousand processing fee is deducted. Exactly forty-seven thousand rupees will reach your bank account.`;

      if (langCode === "ml") {
        headline = `ഫീസ്: ${window.formatRupees(LENDER_KFS_DATA.processing_fee)} | അക്കൗണ്ടിൽ എത്തുന്നത്: ${window.formatRupees(LENDER_KFS_DATA.net_disbursed)}`;
        displayText = `₹50,000 വായ്പയിൽ നിന്ന് ₹3,000 പ്രോസസ്സിംഗ് ഫീസ് കുറച്ച്, ₹47,000 ബാങ്കിൽ നേരിട്ടെത്തും.`;
        spokenText = `അൻപതിനായിരം രൂപയുടെ വായ്പയിൽ മൂവായിരം രൂപ പ്രോസസ്സിംഗ് ഫീസ് കഴിഞ്ഞ്, നാൽപ്പത്തിയേഴായിരം രൂപ നിങ്ങളുടെ ബാങ്ക് അക്കൗണ്ടിൽ നേരിട്ടെത്തും.`;
      } else if (langCode === "hi") {
        headline = `फीस: ${window.formatRupees(LENDER_KFS_DATA.processing_fee)} | खाते में: ${window.formatRupees(LENDER_KFS_DATA.net_disbursed)}`;
        displayText = `₹50,000 लोन में से ₹3,000 प्रोसेसिंग फीस कटकर, ₹47,000 आपके खाते में सीधे जमा होंगे।`;
        spokenText = `पचास हजार रुपये के लोन में से तीन हजार फीस कटकर सैंतालीस हजार रुपये आपके बैंक में आएंगे।`;
      } else if (langCode === "ta") {
        headline = `கட்டணம்: ${window.formatRupees(LENDER_KFS_DATA.processing_fee)} | கணக்கில் சேருவது: ${window.formatRupees(LENDER_KFS_DATA.net_disbursed)}`;
        displayText = `₹50,000 கடனில் ₹3,000 கட்டணம் போக, ₹47,000 உங்கள் வங்கிக் கணக்கில் நேரடியாக சேரும்.`;
        spokenText = `ஐம்பதாயிரம் ரூபாய் கடனில் மூவாயிரம் ரூபாய் கட்டணம் போக, நாற்பத்தேழாயிரம் ரூபாய் உங்கள் வங்கியில் சேரும்.`;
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

    // 5. Out-of-Scope Escalation Handler
    // Strict Guardrail: Never hallucinate or attempt non-approved answers!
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

  return {
    processQuery: processQuery
  };
})();

if (typeof window !== 'undefined') {
  window.QAEngine = QAEngine;
}
