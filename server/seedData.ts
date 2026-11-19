import type { AnalysisJob } from '../src/types/lab.ts';

export function createMockLabJobs(): AnalysisJob[] {
  const now = Date.now();
  const hoursAgo = (h: number) => new Date(now - h * 3600 * 1000).toISOString();

  return [
    {
      id: 'mock-job-annual-checkup-1403',
      title: 'چک آپ سالانه ۱۴۰۳ — پکیج کامل',
      category: 'چک‌آپ کامل',
      status: 'done',
      stage: 'done',
      progress: 100,
      current_page: 2,
      page_count: 2,
      pages: [],
      ocr_text:
        '--- صفحه ۱ ---\nWBC: 6.8 10^3/uL (4.0 - 11.0)\nHemoglobin: 13.8 g/dL (12.0 - 16.0)\nFBS: 114 mg/dL (70 - 99)\nHbA1c: 6.0 % (4.0 - 5.6)\nCreatinine: 1.0 mg/dL (0.6 - 1.2)\n\n--- صفحه ۲ ---\nTotal Cholesterol: 226 mg/dL (< 200)\nTriglycerides: 168 mg/dL (< 150)\nLDL Cholesterol: 144 mg/dL (< 100)\nHDL Cholesterol: 48 mg/dL (> 40)\nVitamin D3: 18 ng/mL (30 - 100)',
      ai_result: {
        test_type: 'آزمایش چکاپ کامل خون، قند و چربی',
        summary_fa:
          'در این آزمایش سطح قند خون ناشتا (۱۱۴) و هموگلوبین A1c اندکی بالاتر از محدوده نرمال قرار دارند که نشان‌دهنده وضعیت پیش‌دیابت است. همچنین کلسترول LDL و تری‌گلیسیرید بالاتر از حد مطلوب و سطح ویتامین D3 پایین‌تر از نرمال گزارش شده است، اما عملکرد کلیه و شمارش سلول‌های خونی کاملاً طبیعی است.',
        health_rating: {
          score: 6,
          label: 'متوسط',
          reasoning:
            'عملکرد کلیه و خون‌سازی طبیعی است، اما افزایش خفیف قند، چربی خون و کمبود ویتامین D نیازمند اصلاح تغذیه و پیگیری است.',
        },
        tags: {
          'قند خون': 'متوسط',
          'لیپید': 'ضعیف',
          'کلیه': 'عالی',
          'خونی': 'عالی',
          'ویتامین‌ها': 'ضعیف',
        },
        possible_reasons: [
          'پایش دوره‌ای سلامت متابولیک و غربالگری دیابت و چربی خون',
          'بررسی سطح ویتامین D به دنبال خستگی یا دردهای عضلانی خفیف',
          'ارزیابی وضعیت پایه عملکرد کلیه و سلول‌های خونی پیش از شروع رژیم یا درمان',
        ],
        factors: [
          {
            name: 'Fasting Blood Sugar (FBS)',
            value: '114',
            unit: 'mg/dL',
            reference_range: '70 - 99',
            status: 'بالا',
            explanation_fa:
              'قند خون ناشتای شما کمی بالاتر از حد طبیعی است و در محدوده پیش‌دیابت قرار دارد؛ کاهش مصرف قند ساده و پیاده‌روی منظم کمک‌کننده است.',
          },
          {
            name: 'HbA1c',
            value: '6.0',
            unit: '%',
            reference_range: '4.0 - 5.6',
            status: 'بالا',
            explanation_fa:
              'میانگین قند خون شما در ۳ ماه گذشته اندکی بالا بوده است که هم‌راستا با قند ناشتای مرزی است.',
          },
          {
            name: 'LDL Cholesterol',
            value: '144',
            unit: 'mg/dL',
            reference_range: '< 100',
            status: 'بالا',
            explanation_fa:
              'کلسترول بد (LDL) بالاتر از حد ایده‌آل است و بهتر است مصرف چربی‌های اشباع و سرخ‌کردنی‌ها محدود شود.',
          },
          {
            name: 'Triglycerides (TG)',
            value: '168',
            unit: 'mg/dL',
            reference_range: '< 150',
            status: 'بالا',
            explanation_fa:
              'تری‌گلیسیرید خون کمی بالا است که معمولاً به مصرف کربوهیدرات‌ها و شیرینی‌ها مرتبط است.',
          },
          {
            name: 'Vitamin D3 (25-OH)',
            value: '18',
            unit: 'ng/mL',
            reference_range: '30 - 100',
            status: 'پایین',
            explanation_fa:
              'سطح ویتامین D بدن ناکافی است و معمولاً با مصرف مکمل زیر نظر پزشک جبران می‌شود.',
          },
          {
            name: 'Hemoglobin (Hb)',
            value: '13.8',
            unit: 'g/dL',
            reference_range: '12.0 - 16.0',
            status: 'نرمال',
            explanation_fa:
              'میزان هموگلوبین و اکسیژن‌رسانی خون کاملاً در محدوده طبیعی است و نشانه کم‌خونی وجود ندارد.',
          },
          {
            name: 'WBC (White Blood Cell)',
            value: '6.8',
            unit: '10^3/uL',
            reference_range: '4.0 - 11.0',
            status: 'نرمال',
            explanation_fa:
              'تعداد گلبول‌های سفید طبیعی است و نشانه عفونت یا التهاب حاد مشاهده نمی‌شود.',
          },
          {
            name: 'Creatinine',
            value: '1.0',
            unit: 'mg/dL',
            reference_range: '0.6 - 1.2',
            status: 'نرمال',
            explanation_fa:
              'شاخص کراتینین نرمال است که نشان‌دهنده عملکرد خوب و سالم کلیه‌هاست.',
          },
        ],
      },
      dart_health_score: 3.0,
      error_message: null,
      created_at: hoursAgo(3),
      updated_at: hoursAgo(3),
    },
    {
      id: 'mock-job-thyroid-cbc-1403',
      title: 'پنل تیروئید و شمارش خون — آزمایشگاه مسعود',
      category: 'تیروئید و هورمون‌ها',
      status: 'done',
      stage: 'done',
      progress: 100,
      current_page: 1,
      page_count: 1,
      pages: [],
      ocr_text:
        '--- صفحه ۱ ---\nTSH: 2.15 mIU/L (0.4 - 4.2)\nFree T4: 1.25 ng/dL (0.8 - 1.8)\nFerritin: 54 ng/mL (15 - 150)\nHemoglobin: 14.2 g/dL (12.0 - 16.0)\nPlatelets: 260 10^3/uL (150 - 450)',
      ai_result: {
        test_type: 'آزمایش عملکرد تیروئید و ذخایر آهن (CBC + Thyroid)',
        summary_fa:
          'تمامی شاخص‌های عملکرد غده تیروئید شامل TSH و Free T4 در محدوده کاملاً مطلوب قرار دارند. همچنین سطح فریتین (ذخیره آهن) و فاکتورهای اصلی خون‌سازی طبیعی هستند و هیچ مورد غیرعادی مشاهده نمی‌شود.',
        health_rating: {
          score: 9,
          label: 'عالی',
          reasoning:
            'تمام فاکتورهای تیروئید، هموگلوبین و ذخیره آهن در بهترین محدوده مرجع قرار دارند.',
        },
        tags: {
          'تیروئید': 'عالی',
          'ذخیره آهن': 'عالی',
          'خونی': 'عالی',
        },
        possible_reasons: [
          'بررسی تعادل هورمون‌های تیروئید برای ارزیابی متابولیسم و سطح انرژی',
          'اطمینان از کافی بودن ذخیره آهن بدن و نبود کم‌خونی نهفته',
          'پیگیری روتین وضعیت سلامت عمومی و پاسخ به سبک زندگی',
        ],
        factors: [
          {
            name: 'TSH',
            value: '2.15',
            unit: 'mIU/L',
            reference_range: '0.4 - 4.2',
            status: 'نرمال',
            explanation_fa:
              'هورمون محرک تیروئید کاملاً متعادل است و نشانه کم‌کاری یا پرکاری تیروئید وجود ندارد.',
          },
          {
            name: 'Free T4',
            value: '1.25',
            unit: 'ng/dL',
            reference_range: '0.8 - 1.8',
            status: 'نرمال',
            explanation_fa:
              'میزان هورمون فعال تیروئید در خون کاملاً نرمال است.',
          },
          {
            name: 'Ferritin',
            value: '54',
            unit: 'ng/mL',
            reference_range: '15 - 150',
            status: 'نرمال',
            explanation_fa:
              'ذخیره آهن بدن در سطح مناسبی قرار دارد.',
          },
          {
            name: 'Hemoglobin (Hb)',
            value: '14.2',
            unit: 'g/dL',
            reference_range: '12.0 - 16.0',
            status: 'نرمال',
            explanation_fa:
              'غلظت هموگلوبین خون کاملاً طبیعی است.',
          },
          {
            name: 'Platelets (PLT)',
            value: '260',
            unit: '10^3/uL',
            reference_range: '150 - 450',
            status: 'نرمال',
            explanation_fa:
              'تعداد پلاکت‌های خون برای انعقاد طبیعی در محدوده نرمال است.',
          },
        ],
      },
      dart_health_score: 4.5,
      error_message: null,
      created_at: hoursAgo(28),
      updated_at: hoursAgo(28),
    },
    {
      id: 'mock-job-liver-lipid-panel',
      title: 'آزمایش کبدی و چربی خون — مهر ۱۴۰۳',
      category: 'کبد و گوارش',
      status: 'done',
      stage: 'done',
      progress: 100,
      current_page: 2,
      page_count: 2,
      pages: [],
      ocr_text:
        '--- صفحه ۱ ---\nALT (SGPT): 64 U/L (5 - 40)\nAST (SGOT): 49 U/L (5 - 40)\nAlkaline Phosphatase: 195 U/L (80 - 306)\nBilirubin Total: 0.9 mg/dL (0.2 - 1.2)\n\n--- صفحه ۲ ---\nTriglycerides: 265 mg/dL (< 150)\nTotal Cholesterol: 242 mg/dL (< 200)\nHDL Cholesterol: 36 mg/dL (> 40)',
      ai_result: {
        test_type: 'پنل آنزیم‌های کبدی و پروفایل چربی',
        summary_fa:
          'آنزیم‌های کبدی (ALT و AST) بالاتر از محدوده نرمال دیده می‌شوند که همراه با تری‌گلیسیرید بالا و HDL پایین می‌تواند مطرح‌کننده کبد چرب باشد. بررسی سونوگرافی کبد و اصلاح رژیم غذایی کم‌چرب و فعالیت بدنی با نظر پزشک توصیه می‌شود.',
        health_rating: {
          score: 4,
          label: 'ضعیف',
          reasoning:
            'افزایش هم‌زمان آنزیم‌های کبدی و تری‌گلیسیرید نیازمند بررسی تخصصی کبد چرب و مدیریت چربی خون است.',
        },
        tags: {
          'کبد': 'ضعیف',
          'لیپید': 'ضعیف',
          'صفرا': 'عالی',
        },
        possible_reasons: [
          'بررسی احتمال کبد چرب یا التهاب خفیف کبدی',
          'پایش چربی خون و ریسک فاکتورهای قلبی عروقی',
          'ارزیابی اثر داروها یا رژیم غذایی بر آنزیم‌های کبدی',
        ],
        factors: [
          {
            name: 'ALT (SGPT)',
            value: '64',
            unit: 'U/L',
            reference_range: '5 - 40',
            status: 'بالا',
            explanation_fa:
              'آنزیم اختصاصی کبد بالاتر از حد طبیعی است که در موارد کبد چرب یا فشار متابولیک به کبد دیده می‌شود.',
          },
          {
            name: 'AST (SGOT)',
            value: '49',
            unit: 'U/L',
            reference_range: '5 - 40',
            status: 'بالا',
            explanation_fa:
              'این آنزیم کبدی نیز افزایش خفیفی دارد و باید همراه با ALT توسط پزشک بررسی شود.',
          },
          {
            name: 'Triglycerides (TG)',
            value: '265',
            unit: 'mg/dL',
            reference_range: '< 150',
            status: 'بالا',
            explanation_fa:
              'تری‌گلیسیرید خون به‌طور قابل‌توجهی بالا است و نیاز به کاهش قند و چربی در رژیم غذایی دارد.',
          },
          {
            name: 'HDL Cholesterol',
            value: '36',
            unit: 'mg/dL',
            reference_range: '> 40',
            status: 'پایین',
            explanation_fa:
              'کلسترول خوب (محافظ قلب) اندکی پایین است؛ ورزش هوازی منظم به افزایش آن کمک می‌کند.',
          },
          {
            name: 'Bilirubin Total',
            value: '0.9',
            unit: 'mg/dL',
            reference_range: '0.2 - 1.2',
            status: 'نرمال',
            explanation_fa:
              'سطح بیلی‌روبین طبیعی است و نشانه انسداد صفراوی یا زردی وجود ندارد.',
          },
        ],
      },
      dart_health_score: 2.0,
      error_message: null,
      created_at: hoursAgo(96),
      updated_at: hoursAgo(96),
    },
    {
      id: 'mock-job-kidney-electrolytes',
      title: 'بررسی کلیه و الکترولیت‌ها — کلینیک دی',
      category: 'کلیه و مجاری ادراری',
      status: 'done',
      stage: 'done',
      progress: 100,
      current_page: 1,
      page_count: 1,
      pages: [],
      ocr_text:
        '--- صفحه ۱ ---\nBUN: 16 mg/dL (7 - 20)\nCreatinine: 0.92 mg/dL (0.6 - 1.2)\nUric Acid: 6.9 mg/dL (3.5 - 7.2)\nSodium (Na): 140 mEq/L (135 - 145)\nPotassium (K): 4.3 mEq/L (3.5 - 5.1)',
      ai_result: {
        test_type: 'پنل عملکرد کلیه و الکترولیت‌ها',
        summary_fa:
          'شاخص‌های تصفیه کلیه (اوره و کراتینین) و الکترولیت‌های سدیم و پتاسیم در محدوده طبیعی قرار دارند. اسید اوریک خون در مرز بالایی محدوده نرمال است و نوشیدن آب کافی در طول روز توصیه می‌شود.',
        health_rating: {
          score: 8,
          label: 'خوب',
          reasoning:
            'عملکرد کلیه‌ها و تعادل الکترولیت‌ها طبیعی است و فقط اسید اوریک نزدیک سقف نرمال قرار دارد.',
        },
        tags: {
          'کلیه': 'عالی',
          'الکترولیت': 'عالی',
          'اسید اوریک': 'خوب',
        },
        possible_reasons: [
          'اطمینان از سلامت کلیه‌ها و تعادل آب و املاح بدن',
          'پایش سطح اسید اوریک برای پیشگیری از سنگ کلیه یا نقرس',
          'بررسی دوره‌ای پیش از تنظیم دوز داروهای روزانه',
        ],
        factors: [
          {
            name: 'Creatinine',
            value: '0.92',
            unit: 'mg/dL',
            reference_range: '0.6 - 1.2',
            status: 'نرمال',
            explanation_fa:
              'قدرت تصفیه کلیه‌ها کاملاً طبیعی و مطلوب است.',
          },
          {
            name: 'BUN (Blood Urea Nitrogen)',
            value: '16',
            unit: 'mg/dL',
            reference_range: '7 - 20',
            status: 'نرمال',
            explanation_fa:
              'سطح نیتروژن اوره خون در محدوده سالم قرار دارد.',
          },
          {
            name: 'Uric Acid',
            value: '6.9',
            unit: 'mg/dL',
            reference_range: '3.5 - 7.2',
            status: 'نرمال',
            explanation_fa:
              'در محدوده طبیعی اما نزدیک به حد بالا است؛ نوشیدن مایعات فراوان مفید است.',
          },
          {
            name: 'Sodium (Na)',
            value: '140',
            unit: 'mEq/L',
            reference_range: '135 - 145',
            status: 'نرمال',
            explanation_fa:
              'تعادل سدیم بدن کاملاً طبیعی است.',
          },
          {
            name: 'Potassium (K)',
            value: '4.3',
            unit: 'mEq/L',
            reference_range: '3.5 - 5.1',
            status: 'نرمال',
            explanation_fa:
              'سطح پتاسیم خون برای عملکرد قلب و عضلات در حد ایده‌آل است.',
          },
        ],
      },
      dart_health_score: 4.0,
      error_message: null,
      created_at: hoursAgo(210),
      updated_at: hoursAgo(210),
    },
  ];
}
