import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Menu, type MenuEntry } from 'glisse';
import { GlassCard } from './GlassCard';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Dna,
  FileCheck2,
  FileText,
  ImagePlus,
  Loader2,
  Tag,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  LAB_CATEGORIES,
  TRISOMY_TEST_TYPES,
  type TestCategory,
  type TrisomyTestType,
  type UserPublic,
} from '../types/lab';
import { apiFetch } from '../utils/apiClient';
import { toPersianDigits } from '../utils/formatters';
import { generateSampleLabReportFiles } from '../utils/sampleReportGenerator';

interface SelectedImage {
  id: string;
  file: File;
  previewUrl: string;
}

interface AddLabResultScreenProps {
  user: UserPublic;
  initialCategory?: TestCategory;
  onCancel: () => void;
  onJobCreated: (jobId: string, updatedUser?: UserPublic) => void;
  onOpenBilling: () => void;
}

const GENERAL_TITLE_SUGGESTIONS = [
  'آزمایش بابا',
  'آزمایش مامان',
  'چک‌آپ خودم',
  'آزمایش پدربزرگ',
];

const TRISOMY_TITLE_SUGGESTIONS = [
  'چک‌آپ بارداری خودم',
  'آزمایش همسرم',
  'نوبت دکتر زنان',
  'گزارش آزمایشگاه',
];

const TRISOMY_TYPE_OPTIONS: Array<{
  type: TrisomyTestType;
  description: string;
}> = [
  {
    type: TRISOMY_TEST_TYPES[0],
    description: 'هفته‌های ۱۱ تا ۱۳+۶ · سونوگرافی NT و مارکرهای PAPP-A و β-hCG',
  },
  {
    type: TRISOMY_TEST_TYPES[1],
    description: 'از هفته ۱۰ بارداری · بررسی DNA آزاد جنین و تریزومی‌های ۲۱، ۱۸ و ۱۳',
  },
  {
    type: TRISOMY_TEST_TYPES[2],
    description: 'هفته‌های ۱۵ تا ۲۰ · بررسی مارکرهای خونی AFP، uE3، hCG و Inhibin-A',
  },
  {
    type: TRISOMY_TEST_TYPES[3],
    description: 'ارزیابی یکپارچه و ترکیبی نتایج غربالگری سه‌ماهه اول و دوم',
  },
];

export function AddLabResultScreen({
  user,
  initialCategory,
  onCancel,
  onJobCreated,
  onOpenBilling,
}: AddLabResultScreenProps) {
  const isOperator = user.role === 'operator';
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TestCategory>(
    initialCategory ?? LAB_CATEGORIES[0]
  );
  const [trisomyType, setTrisomyType] = useState<TrisomyTestType>(
    TRISOMY_TEST_TYPES[0]
  );
  const [selectedOwnerId, setSelectedOwnerId] = useState<string>('');
  const [patients, setPatients] = useState<UserPublic[]>([]);
  const [patientContext, setPatientContext] = useState('');
  const [showPatientContext, setShowPatientContext] = useState(false);
  const [images, setImages] = useState<SelectedImage[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [generatingSample, setGeneratingSample] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [paymentRequired, setPaymentRequired] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const imagesRef = useRef<SelectedImage[]>([]);
  imagesRef.current = images;

  useEffect(() => {
    return () => {
      for (const img of imagesRef.current) {
        URL.revokeObjectURL(img.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOperator) return;
    let active = true;
    const loadPatients = async () => {
      try {
        const res = await apiFetch('/api/users/');
        if (!res.ok) return;
        const data = (await res.json()) as { users?: UserPublic[] };
        if (active && Array.isArray(data.users)) {
          setPatients(data.users.filter((u) => u.role === 'patient'));
        }
      } catch {
        // Optional helper dropdown
      }
    };
    void loadPatients();
    return () => {
      active = false;
    };
  }, [isOperator]);

  const categoryMenuItems: MenuEntry[] = useMemo(
    () =>
      LAB_CATEGORIES.map((cat) => ({
        label: cat,
        icon:
          category === cat ? (
            <Check className="h-4 w-4 text-teal-700" />
          ) : undefined,
        onSelect: () => setCategory(cat),
      })),
    [category]
  );

  const isTrisomyCategory = category === 'غربالگری بارداری و تریزومی';

  const appendFiles = (fileList: FileList | File[]) => {
    setErrorMsg(null);
    const validFiles = Array.from(fileList).filter((f) =>
      f.type.startsWith('image/')
    );
    if (validFiles.length === 0) {
      setErrorMsg('لطفاً فقط فایل تصویری (JPG, PNG, WEBP) انتخاب کنید.');
      return;
    }

    const nextItems: SelectedImage[] = validFiles.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setImages((prev) => [...prev, ...nextItems].slice(0, 20));
  };

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        URL.revokeObjectURL(target.previewUrl);
      }
      return prev.filter((item) => item.id !== id);
    });
  };

  const moveImage = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= images.length) return;
    setImages((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(targetIdx, 0, item);
      return copy;
    });
  };

  const handleLoadSampleReport = async () => {
    try {
      setGeneratingSample(true);
      setErrorMsg(null);
      const sampleFiles = await generateSampleLabReportFiles();
      if (!title.trim()) {
        setTitle(
          isTrisomyCategory
            ? 'چک‌آپ بارداری خودم — برگه نمونه'
            : 'آزمایش بابا — چکاپ نمونه'
        );
      }
      appendFiles(sampleFiles);
    } catch {
      setErrorMsg('امکان آماده‌سازی تصویر نمونه وجود نداشت.');
    } finally {
      setGeneratingSample(false);
    }
  };

  const canSubmit =
    user.canAnalyze &&
    title.trim().length > 0 &&
    images.length > 0 &&
    !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setErrorMsg(null);
    setPaymentRequired(false);

    try {
      const formData = new FormData();
      formData.append('title', title.trim());
      formData.append('category', category);
      if (isTrisomyCategory) {
        formData.append('trisomy_type', trisomyType);
      }
      if (patientContext.trim()) {
        formData.append('patient_context', patientContext.trim());
      }
      if (isOperator && selectedOwnerId) {
        formData.append('owner_id', selectedOwnerId);
      }
      for (const item of images) {
        formData.append('images', item.file, item.file.name);
      }

      const response = await apiFetch('/api/jobs/', {
        method: 'POST',
        body: formData,
      });

      const data = await response.json();
      if (!response.ok) {
        if (response.status === 402 || data.code === 'PAYMENT_REQUIRED') {
          setPaymentRequired(true);
        }
        throw new Error(data.error || 'خطا در ارسال تصاویر به سرور');
      }

      onJobCreated(data.job_id, data.user as UserPublic | undefined);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'ارسال تصاویر با خطا مواجه شد.'
      );
      setSubmitting(false);
    }
  };

  return (
    <section className="px-4 py-6 pb-16 sm:px-6 lg:px-7">
      {/* Screen Header */}
      <div className="flex items-center justify-between border-b border-white/65 pb-5">
        <div>
          <h1 className="text-xl font-bold text-slate-900 sm:text-2xl">
            {isTrisomyCategory
              ? 'ثبت آزمایش غربالگری تریزومی در بارداری'
              : 'افزودن نتیجه آزمایش'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            عنوان، دسته‌بندی و تصاویر صفحات برگه آزمایش را مشخص و بارگذاری نمایید.
          </p>
        </div>

        <Button variant="glass" onClick={onCancel}>
          انصراف
        </Button>
      </div>

      {!user.canAnalyze && !isOperator && (
        <GlassCard className="mt-6 rounded-2xl border border-amber-200 bg-amber-50/75 p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-bold text-amber-900">
                نیاز به فعال‌سازی طرح یا پرداخت هزینه تک‌آزمایش
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-amber-800">
                برای ثبت و تحلیل برگه آزمایش، ابتدا هزینه یک تحلیل (۸۹,۰۰۰ تومان) یا یکی از بسته‌های اشتراکی را انتخاب و فعال کنید.
              </p>
            </div>
            <Button
              variant="filled"
              icon={<CreditCard className="h-4 w-4" aria-hidden="true" />}
              onClick={onOpenBilling}
              className="shrink-0 self-start sm:self-auto"
            >
              انتخاب طرح و پرداخت
            </Button>
          </div>
        </GlassCard>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
        >
          <span>{errorMsg}</span>
          {paymentRequired && (
            <Button
              variant="filled"
              onClick={onOpenBilling}
              className="!min-h-[34px] !px-3 !text-xs"
            >
              پرداخت و فعال‌سازی
            </Button>
          )}
        </div>
      )}

      <div className="mt-8 grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Right Column (Glisse Form & Uploader Cards) */}
        <div className="space-y-6 lg:col-span-5">
          <GlassCard className="relative z-30 rounded-2xl p-5 sm:p-6">
            <label
              htmlFor="lab-title-input"
              className="block text-sm font-semibold text-slate-900"
            >
              عنوان آزمایش
            </label>
            <div className="mt-2.5">
              <Input
                id="lab-title-input"
                type="text"
                value={title}
                onValueChange={setTitle}
                icon={<FileText className="h-4 w-4" aria-hidden="true" />}
                placeholder={
                  isTrisomyCategory
                    ? 'مثلاً: چک‌آپ بارداری خودم — هفته ۱۲'
                    : 'مثلاً: آزمایش بابا — آبان ۱۴۰۳'
                }
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {(isTrisomyCategory
                ? TRISOMY_TITLE_SUGGESTIONS
                : GENERAL_TITLE_SUGGESTIONS
              ).map((suggestion) => (
                <Button
                  key={suggestion}
                  variant="glass"
                  onClick={() => setTitle(suggestion)}
                  className="!min-h-[34px] !px-3 !py-1 !text-xs !font-medium"
                >
                  {suggestion}
                </Button>
              ))}
            </div>

            {/* Glisse Category Dropdown (entire bar opens Menu) */}
            <div className="mt-6 border-t border-slate-900/10 pt-5">
              <span className="block text-sm font-semibold text-slate-900">
                دسته‌بندی آزمایش
              </span>
              <p className="mt-0.5 text-xs text-slate-500">
                دسته مرتبط با این برگه آزمایش را از منو انتخاب کنید.
              </p>

              <Menu
                aria-label="انتخاب دسته‌بندی آزمایش"
                className="lab-category-menu relative z-50 mt-3 w-full"
                align="start"
                icon={
                  <span className="flex w-full items-center justify-between gap-3 px-3.5 text-sm font-semibold text-slate-900 whitespace-nowrap">
                    <span className="flex items-center gap-2 truncate">
                      <Tag
                        className="h-4 w-4 shrink-0 text-teal-700"
                        aria-hidden="true"
                      />
                      <span className="truncate">{category}</span>
                    </span>
                    <ChevronDown
                      className="h-4 w-4 shrink-0 text-slate-500"
                      aria-hidden="true"
                    />
                  </span>
                }
                items={categoryMenuItems}
              />
            </div>

            {/* Optional Clinic Operator Assignment to Registered Patient */}
            {isOperator && patients.length > 0 && (
              <div className="mt-5 border-t border-slate-900/10 pt-4">
                <label
                  htmlFor="assign-patient-select"
                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-800"
                >
                  <UserCheck className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
                  <span>ثبت در پرونده بیمار (اختیاری — رایگان برای اپراتور)</span>
                </label>
                <select
                  id="assign-patient-select"
                  value={selectedOwnerId}
                  onChange={(e) => setSelectedOwnerId(e.target.value)}
                  className="mt-2 h-[42px] w-full rounded-[14px] border border-white/80 bg-white/75 px-3 text-xs font-medium text-slate-800 outline-none focus:ring-2 focus:ring-teal-600"
                >
                  <option value="">پرونده عمومی پذیرش کلینیک</option>
                  {patients.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.fullName} (@{p.username})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Optional Patient Context Accordion (collapsed by default) */}
            {!isTrisomyCategory && (
              <div className="mt-5 border-t border-slate-900/10 pt-4">
                <button
                  type="button"
                  aria-expanded={showPatientContext}
                  onClick={() => setShowPatientContext((prev) => !prev)}
                  className="flex w-full items-center justify-between rounded-xl px-1 py-1 text-xs font-semibold text-slate-700 transition-colors hover:text-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  <span>اطلاعات تکمیلی بیمار (سن، جنس، دارو...) — اختیاری</span>
                  <ChevronDown
                    className={`h-4 w-4 text-slate-500 transition-transform duration-200 ${
                      showPatientContext ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>

                {showPatientContext && (
                  <div className="lab-glass-well mt-2.5 rounded-xl p-2.5">
                    <textarea
                      aria-label="اطلاعات تکمیلی بیمار"
                      value={patientContext}
                      onChange={(e) => setPatientContext(e.target.value)}
                      rows={3}
                      placeholder="مثلاً: آقا ۳۸ ساله، ناشتا، سابقه کم‌کاری تیروئید، مصرف لووتیروکسین ۵۰..."
                      className="w-full resize-none bg-transparent text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 outline-none"
                    />
                  </div>
                )}
              </div>
            )}
          </GlassCard>

          {/* Dedicated Section: Trisomy Screening Test Type */}
          {isTrisomyCategory && (
            <GlassCard className="relative z-20 rounded-2xl p-5 sm:p-6">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Dna className="h-4 w-4 text-teal-700" aria-hidden="true" />
                <span>نوع آزمایش غربالگری تریزومی</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                مشخص کنید برگه بارگذاری‌شده مربوط به کدام نوع آزمایش غربالگری است.
              </p>

              <div
                role="radiogroup"
                aria-label="نوع آزمایش غربالگری تریزومی"
                className="mt-4 space-y-2.5"
              >
                {TRISOMY_TYPE_OPTIONS.map((option) => {
                  const selected = trisomyType === option.type;
                  return (
                    <button
                      key={option.type}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => setTrisomyType(option.type)}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl border px-3.5 py-3 text-right transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        selected
                          ? 'border-teal-700/45 bg-white/90 shadow-[0_4px_14px_rgba(15,118,110,0.12)] ring-1 ring-teal-700/20'
                          : 'border-white/75 bg-white/45 hover:bg-white/70'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-xs font-bold ${
                            selected ? 'text-teal-900' : 'text-slate-800'
                          }`}
                        >
                          {option.type}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                          {option.description}
                        </p>
                      </div>

                      <CheckCircle2
                        className={`mt-0.5 h-4 w-4 shrink-0 transition-opacity ${
                          selected
                            ? 'text-teal-700 opacity-100'
                            : 'text-slate-300 opacity-60'
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </GlassCard>
          )}

          {/* Image Picker Card */}
          <GlassCard className="relative z-10 rounded-2xl p-5 sm:p-6">
            <h2 className="text-sm font-semibold text-slate-900">
              انتخاب تصاویر برگه آزمایش
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              در نور مناسب و بدون لرزش از صفحات برگه آزمایش عکس بگیرید.
            </p>

            {/* Hidden File Inputs */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => {
                if (e.target.files) appendFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={(e) => {
                if (e.target.files) appendFiles(e.target.files);
                e.target.value = '';
              }}
              className="hidden"
            />

            <div className="mt-4 grid grid-cols-2 gap-3">
              <Button
                variant="glass"
                icon={<Camera className="h-4 w-4" aria-hidden="true" />}
                onClick={() => cameraInputRef.current?.click()}
                className="w-full justify-center"
              >
                دوربین
              </Button>

              <Button
                variant="glass"
                icon={<ImagePlus className="h-4 w-4" aria-hidden="true" />}
                onClick={() => galleryInputRef.current?.click()}
                className="w-full justify-center"
              >
                انتخاب از گالری
              </Button>
            </div>

            {/* Desktop Drag & Drop */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files) appendFiles(e.dataTransfer.files);
              }}
              onClick={() => galleryInputRef.current?.click()}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border border-dashed px-4 py-8 text-center transition-colors ${
                dragActive
                  ? 'border-teal-600 bg-teal-50/60'
                  : 'lab-glass-well border-slate-400/40 hover:border-teal-600/60 hover:bg-white/60'
              }`}
            >
              <Upload className="h-6 w-6 text-slate-400" aria-hidden="true" />
              <p className="mt-2 text-xs font-medium text-slate-700">
                تصاویر را اینجا بکشید یا برای انتخاب کلیک کنید
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                پشتیبانی از چند صفحه هم‌زمان (تا ۲۰ صفحه)
              </p>
            </div>

            <div className="mt-4 border-t border-slate-900/10 pt-4">
              <Button
                variant="glass"
                tint="#0f766e"
                disabled={generatingSample}
                icon={
                  generatingSample ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                  )
                }
                onClick={handleLoadSampleReport}
                className="w-full justify-center !text-xs"
              >
                بارگذاری برگه آزمایش نمونه برای تست OCR
              </Button>
            </div>
          </GlassCard>
        </div>

        {/* Left Column (Pages Preview & Reorder Card) */}
        <GlassCard className="relative z-10 flex flex-col justify-between rounded-2xl p-5 sm:p-6 lg:col-span-7">
          <div>
            <div className="flex items-center justify-between border-b border-slate-900/10 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                پیش‌نمایش و ترتیب صفحات
              </h2>
              <span className="text-xs font-medium text-slate-500 tabular-nums">
                {toPersianDigits(images.length)} صفحه انتخاب‌شده
              </span>
            </div>

            {images.length === 0 ? (
              <div className="flex min-h-[280px] flex-col items-center justify-center text-center text-slate-400">
                <ImagePlus className="h-10 w-10 stroke-[1.5]" aria-hidden="true" />
                <p className="mt-3 text-sm font-medium text-slate-600">
                  هنوز تصویری اضافه نشده است
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  پس از انتخاب، ترتیب صفحات را می‌توانید اینجا تنظیم کنید.
                </p>
              </div>
            ) : (
              <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
                {images.map((item, idx) => (
                  <div
                    key={item.id}
                    className="lab-glass-well flex flex-col overflow-hidden rounded-xl"
                  >
                    <div className="relative aspect-[3/4] w-full overflow-hidden bg-slate-100/70">
                      <img
                        src={item.previewUrl}
                        alt={`صفحه ${toPersianDigits(idx + 1)}`}
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute top-2 right-2 rounded-lg bg-slate-900/75 px-2 py-0.5 text-xs font-semibold text-white backdrop-blur-md tabular-nums">
                        صفحه {toPersianDigits(idx + 1)}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-1 border-t border-white/65 p-1.5">
                      <div className="flex items-center gap-1">
                        <Button
                          variant="glass"
                          disabled={idx === 0}
                          onClick={() => moveImage(idx, -1)}
                          title="انتقال به صفحه قبل"
                          aria-label="انتقال به صفحه قبل"
                          icon={<ArrowRight className="h-4 w-4" />}
                          className="!h-9 !w-9 !min-h-0"
                        />
                        <Button
                          variant="glass"
                          disabled={idx === images.length - 1}
                          onClick={() => moveImage(idx, 1)}
                          title="انتقال به صفحه بعد"
                          aria-label="انتقال به صفحه بعد"
                          icon={<ArrowLeft className="h-4 w-4" />}
                          className="!h-9 !w-9 !min-h-0"
                        />
                      </div>

                      <Button
                        variant="glass"
                        destructive
                        onClick={() => removeImage(item.id)}
                        title="حذف صفحه"
                        aria-label="حذف صفحه"
                        icon={<Trash2 className="h-4 w-4" />}
                        className="!h-9 !w-9 !min-h-0"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Primary Action */}
          <div className="mt-6 border-t border-slate-900/10 pt-5">
            <Button
              variant="filled"
              disabled={!canSubmit}
              onClick={handleSubmit}
              icon={
                submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                )
              }
              className="w-full justify-center"
            >
              {submitting ? 'در حال بارگذاری تصاویر...' : 'مرحله بعد و استخراج متن'}
            </Button>
          </div>
        </GlassCard>
      </div>
    </section>
  );
}
