import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useColorScheme } from 'nativewind';
import { getApiErrorMessage } from '~/lib/api-client';
import { unwrapApiData } from '~/lib/content-adapter';
import {
  changeMyCreatorPlanLifecycle, createMyCreatorPlan, fetchMyCreatorApplication, fetchMyCreatorPlans,
  publishMyCreatorPlan, submitCreatorApplication, updateMyCreatorPlan,
  createMyMerchantProfile, declareMyCreatorMarkets, fetchMyCreatorMarkets, submitMyCreatorMarketQualification,
  type CreatorApplication, type CreatorPlan, type CreatorPlanTerms,
} from '~/lib/creator-studio-api';
import { useAuthStore } from '~/store/auth-store';
import { useTranslation } from '~/lib/i18n/use-translation';
import { useLocaleStore } from '~/lib/i18n/locale-store';
import { getLocaleTag } from '~/lib/i18n/locale';

const BLUE = '#1d9bf0';
const TYPES = [
  ['PERSONAL', 'creator.personalCreator'], ['WRITER', 'creator.writer'], ['VIDEO_CREATOR', 'creator.videoCreator'],
  ['DEVELOPER', 'creator.developer'], ['ARTIST', 'creator.artist'], ['OTHER', 'creator.other'],
] as const;
const makeKey = (prefix: string) => prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12);
const message = (r: any, fallback: string) => r.error?.message || getApiErrorMessage(r.data, fallback, r.response.status);
function Field({ label, value, onChangeText, placeholder, multiline = false, numeric = false, disabled = false }: any) {
  return <View className="mb-3">
    <Text className="mb-1 text-sm font-semibold text-neutral-700 dark:text-neutral-300">{label}</Text>
    <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor="#888"
      editable={!disabled} keyboardType={numeric ? 'numeric' : 'default'} multiline={multiline} maxLength={multiline ? 2000 : 120}
      textAlignVertical={multiline ? 'top' : 'center'}
      className={'rounded-xl border border-neutral-200 bg-white px-3 py-3 text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-white ' + (multiline ? 'min-h-24' : 'min-h-12')} />
  </View>;
}
function Button({ title, onPress, secondary = false, disabled = false }: any) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    className={'min-h-11 items-center justify-center rounded-full px-4 py-2 ' + (secondary ? 'border border-neutral-300 dark:border-neutral-700' : 'bg-sky-500') + (disabled ? ' opacity-50' : '')}>
    <Text className={'text-sm font-bold ' + (secondary ? 'text-neutral-800 dark:text-neutral-200' : 'text-white')}>{title}</Text>
  </Pressable>;
}
function validApp(v: any): v is CreatorApplication {
  return !!v && typeof v.application_id === 'string' && ['PENDING','APPROVED','REJECTED'].includes(v.status) &&
    typeof v.grant_state === 'string' && typeof v.version === 'number' && typeof v.created_at === 'string';
}
function validPlan(v: any): v is CreatorPlan {
  if (!v || typeof v.planId !== 'string' || !/^plan_[a-f0-9]{64}$/.test(v.planId) ||
      typeof v.creatorId !== 'string' || typeof v.name !== 'string' || typeof v.tier !== 'string' ||
      !['MONTHLY','YEARLY'].includes(v.billingInterval) || typeof v.currency !== 'string' ||
      !Array.isArray(v.benefits) || !['DRAFT','ACTIVE','PAUSED','RETIRED'].includes(v.status) ||
      typeof v.etag !== 'string') return false;
  const mode = v.priceMode ?? 'FIXED';
  const kind = v.offerKind ?? 'STANDARD';
  const priceValid = mode === 'FIXED'
    ? Number.isSafeInteger(v.priceMinor) && v.priceMinor >= 0 && v.priceMinor <= 2147483647 &&
      v.minimumPriceMinor == null && v.suggestedPriceMinor == null && v.maximumPriceMinor == null
    : mode === 'FLEXIBLE' && v.priceMinor === null &&
      Number.isSafeInteger(v.minimumPriceMinor) && v.minimumPriceMinor >= 1 &&
      Number.isSafeInteger(v.suggestedPriceMinor) && v.suggestedPriceMinor >= v.minimumPriceMinor &&
      Number.isSafeInteger(v.maximumPriceMinor) && v.maximumPriceMinor >= v.suggestedPriceMinor &&
      v.maximumPriceMinor <= 2147483647;
  const offerValid = kind === 'STANDARD' ? v.foundingCapacity == null :
    kind === 'FOUNDING' && Number.isSafeInteger(v.foundingCapacity) && v.foundingCapacity >= 1 && v.foundingCapacity <= 2147483647 &&
    (mode !== 'FIXED' || v.priceMinor >= 1);
  return priceValid && offerValid && v.benefits.length <= 20 &&
    v.benefits.every((b: unknown) => typeof b === 'string' && b.length > 0 && b.length <= 180);
}
function priceLabel(minor: number, currency: string, localeTag: string) {
  try {
    const digits = new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    return new Intl.NumberFormat(localeTag, { style: 'currency', currency }).format(minor / (10 ** digits));
  } catch { return currency + ' ' + minor; }
}

export default function CreatorStudioScreen() {
  const router = useRouter();
  const t = useTranslation();
  const locale = useLocaleStore(state => state.locale);
  const localeTag = getLocaleTag(locale);
  const { colorScheme } = useColorScheme();
  const dark = colorScheme === 'dark';
  const authStatus = useAuthStore(s => s.status);
  const viewerId = useAuthStore(s => s.user?.id ?? null);
  const viewerRef = useRef<string | null>(viewerId);
  viewerRef.current = viewerId;
  const previousViewerIdRef = useRef<string | null>(viewerId);
  const isCurrentViewer = (owner: string) =>
    viewerRef.current === owner &&
    useAuthStore.getState().status === 'authenticated' &&
    useAuthStore.getState().user?.id === owner;
  const [application, setApplication] = useState<CreatorApplication | null>(null);
  const [loadedViewerId, setLoadedViewerId] = useState<string | null>(null);
  const [plans, setPlans] = useState<CreatorPlan[]>([]);
  const [creatorType, setCreatorType] = useState<string>('PERSONAL');
  const [statement, setStatement] = useState('');
  const [name, setName] = useState('');
  const [tier, setTier] = useState('supporter');
  const [interval, setInterval] = useState<'MONTHLY'|'YEARLY'>('MONTHLY');
  const [priceMode, setPriceMode] = useState<'FIXED'|'FLEXIBLE'>('FIXED');
  const [price, setPrice] = useState('900');
  const [minimumPrice, setMinimumPrice] = useState('500');
  const [suggestedPrice, setSuggestedPrice] = useState('900');
  const [maximumPrice, setMaximumPrice] = useState('2000');
  const [offerKind, setOfferKind] = useState<'STANDARD'|'FOUNDING'>('STANDARD');
  const [foundingCapacity, setFoundingCapacity] = useState('100');
  const [currency, setCurrency] = useState('USD');
  const [benefits, setBenefits] = useState('Exclusive member content');
  const [editing, setEditing] = useState<CreatorPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [busyPlan, setBusyPlan] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [marketMerchantId, setMarketMerchantId] = useState('');
  const [merchantType, setMerchantType] = useState<'INDIVIDUAL'|'BUSINESS'|'BRAND'|'ORGANIZATION'|'SERVICE_PROVIDER'>('INDIVIDUAL');
  const [merchantDisplayName, setMerchantDisplayName] = useState('');
  const [identityRef, setIdentityRef] = useState('');
  const [establishmentCountry, setEstablishmentCountry] = useState('');
  const [sellerLegalForm, setSellerLegalForm] = useState<'INDIVIDUAL'|'SOLE_PROPRIETOR'|'CORPORATION'|'LLC'|'PARTNERSHIP'|'NONPROFIT'|'OTHER'>('INDIVIDUAL');
  const [taxResidenceCountry, setTaxResidenceCountry] = useState('');
  const [marketCodes, setMarketCodes] = useState('');
  const [marketSaving, setMarketSaving] = useState(false);
  const [marketDeclarations, setMarketDeclarations] = useState<Array<{ marketCode: string; declarationVersion: number; state: 'SELECTED'|'REVIEW_REQUIRED'|'ACTIVE'|'SUSPENDED'|'UNSUPPORTED' }>>([]);
  const [qualificationEvidenceRefs, setQualificationEvidenceRefs] = useState('');

  const load = useCallback(async (refresh = false) => {
    if (authStatus === 'loading') return;
    if (authStatus !== 'authenticated' || !viewerId) { setLoading(false); return; }
    const owner = viewerId;
    if (refresh) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const result = await fetchMyCreatorApplication({ expectedAccountId: owner });
      if (viewerRef.current !== owner) return;
      if (result.response.status === 401) { router.replace(('/login?returnTo=' + encodeURIComponent('/creator-studio')) as never); return; }
      if (!result.response.ok) throw new Error(message(result, t('creator.loadApplicationFailed')));
      const payload = unwrapApiData<{ application: CreatorApplication | null }>(result.data);
      if (!payload || (payload.application !== null && !validApp(payload.application))) throw new Error(t('creator.invalidApplication'));
      setApplication(payload.application);
      if (payload.application?.status === 'APPROVED' && payload.application.grant_state === 'GRANTED') {
        const planResult = await fetchMyCreatorPlans({ limit: 50, expectedAccountId: owner });
        if (viewerRef.current !== owner) return;
        if (!planResult.response.ok) throw new Error(message(planResult, t('creator.loadPlansFailed')));
        const page = unwrapApiData<{ docs: CreatorPlan[] }>(planResult.data);
        if (!page || !Array.isArray(page.docs) || !page.docs.every(validPlan)) throw new Error(t('creator.invalidPlans'));
        setPlans(page.docs);
      } else setPlans([]);
      setLoadedViewerId(owner);
    } catch (e) { if (viewerRef.current === owner) setError(e instanceof Error ? e.message : t('creator.loadFailed')); }
    finally { if (viewerRef.current === owner) { setLoading(false); setRefreshing(false); } }
  }, [authStatus, router, viewerId, t]);

  useEffect(() => {
    if (previousViewerIdRef.current !== viewerId) {
      previousViewerIdRef.current = viewerId;
      setApplication(null);
      setPlans([]);
      setLoadedViewerId(null);
      setEditing(null);
      setCreatorType('PERSONAL');
      setStatement('');
      setName('');
      setTier('supporter');
      setInterval('MONTHLY');
      setPriceMode('FIXED');
      setPrice('900');
      setMinimumPrice('500');
      setSuggestedPrice('900');
      setMaximumPrice('2000');
      setOfferKind('STANDARD');
      setFoundingCapacity('100');
      setCurrency('USD');
      setBenefits('Exclusive member content');
      setSaving(false);
      setBusyPlan(null);
      setError('');
      setNotice('');
      setMarketMerchantId(''); setMerchantType('INDIVIDUAL'); setMerchantDisplayName(''); setIdentityRef('');
      setEstablishmentCountry(''); setSellerLegalForm('INDIVIDUAL'); setTaxResidenceCountry(''); setMarketCodes(''); setMarketSaving(false);
      setMarketDeclarations([]); setQualificationEvidenceRefs('');
    }
    if (authStatus !== 'loading') void load();
    return () => { /* account identity guards late responses */ };
  }, [authStatus, load, viewerId]);

  const submitApplication = useCallback(async () => {
    if (saving) return;
    const owner = viewerId;
    if (!owner || !isCurrentViewer(owner)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const r = await submitCreatorApplication(creatorType, statement.trim(), makeKey('creator_apply'), owner);
      if (!isCurrentViewer(owner)) return;
      if (!r.response.ok) throw new Error(message(r, t('creator.applicationFailed')));
      setNotice(t('creator.applicationSubmitted'));
      await load();
    } catch (e) { if (isCurrentViewer(owner)) setError(e instanceof Error ? e.message : t('creator.applicationFailed')); }
    finally { if (isCurrentViewer(owner)) setSaving(false); }
  }, [creatorType, load, saving, statement, viewerId, t]);


  const createMerchantProfile = async () => {
    if (marketSaving) return;
    const owner = viewerId;
    if (!owner || !isCurrentViewer(owner)) return;
    setMarketSaving(true); setError(''); setNotice('');
    try {
      const r = await createMyMerchantProfile({ merchantType, displayName: merchantDisplayName.trim(), identityRef: identityRef.trim() }, makeKey('merchant_onboard'), owner);
      if (!isCurrentViewer(owner)) return;
      if (!r.response.ok) throw new Error(message(r, t('creator.merchantFailed')));
      const data = unwrapApiData<{ merchantId: string }>(r.data);
      if (!data || typeof data.merchantId !== 'string' || !/^mrc_[A-Za-z0-9]{26}$/.test(data.merchantId)) throw new Error(t('creator.invalidMerchantId'));
      setMarketMerchantId(data.merchantId);
      setNotice(t('creator.merchantCreated'));
    } catch (e) { if (isCurrentViewer(owner)) setError(e instanceof Error ? e.message : t('creator.merchantFailed')); }
    finally { if (isCurrentViewer(owner)) setMarketSaving(false); }
  };
  const submitMarketDeclaration = async () => {
    if (marketSaving) return;
    const owner = viewerId;
    if (!owner || !isCurrentViewer(owner)) return;
    const markets = [...new Set(marketCodes.split(/[,，\n\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean))];
    if (!/^[A-Z]{2}$/.test(establishmentCountry.trim().toUpperCase()) || !/^[A-Z]{2}$/.test(taxResidenceCountry.trim().toUpperCase()) ||
        markets.length < 1 || markets.length > 50 || !markets.every(code => /^[A-Z]{2}(?:-[A-Z0-9]{1,8})?$/.test(code))) {
      setError(t('creator.invalidCountryCodes')); return;
    }
    setMarketSaving(true); setError(''); setNotice('');
    try {
      const r = await declareMyCreatorMarkets(marketMerchantId.trim(), {
        sellerEstablishmentCountry: establishmentCountry.trim().toUpperCase(), sellerLegalForm,
        sellerTaxResidenceCountry: taxResidenceCountry.trim().toUpperCase(), markets,
      }, makeKey('market_declare'), owner);
      if (!isCurrentViewer(owner)) return;
      if (!r.response.ok) throw new Error(message(r, t('creator.declarationFailed')));
      const declared = unwrapApiData<{ markets: Array<{ marketCode: string; declarationVersion: number; state: 'SELECTED'|'REVIEW_REQUIRED'|'ACTIVE'|'SUSPENDED'|'UNSUPPORTED' }> }>(r.data);
      if (!declared || !Array.isArray(declared.markets) || !declared.markets.every(m =>
          m && typeof m.marketCode === 'string' && Number.isSafeInteger(m.declarationVersion) && m.declarationVersion > 0 &&
          ['SELECTED','REVIEW_REQUIRED','ACTIVE','SUSPENDED','UNSUPPORTED'].includes(m.state))) {
        throw new Error(t('creator.invalidDeclaration'));
      }
      setMarketDeclarations(declared.markets);
      setNotice(t('creator.declarationSaved'));
    } catch (e) { if (isCurrentViewer(owner)) setError(e instanceof Error ? e.message : t('creator.declarationFailed')); }
    finally { if (isCurrentViewer(owner)) setMarketSaving(false); }
  };

  const refreshMarketDeclarations = async () => {
    if (marketSaving) return;
    const owner = viewerId;
    const merchantId = marketMerchantId.trim();
    if (!owner || !isCurrentViewer(owner) || !/^mrc_[A-Za-z0-9]{26}$/.test(merchantId)) {
      setError(t('creator.invalidMerchantNumber')); return;
    }
    setMarketSaving(true); setError(''); setNotice('');
    try {
      const r = await fetchMyCreatorMarkets(merchantId, owner);
      if (!isCurrentViewer(owner)) return;
      if (!r.response.ok) throw new Error(message(r, t('creator.readDeclarationFailed')));
      const data = unwrapApiData<{ markets: Array<{ marketCode: string; declarationVersion: number; state: 'SELECTED'|'REVIEW_REQUIRED'|'ACTIVE'|'SUSPENDED'|'UNSUPPORTED' }> }>(r.data);
      if (!data || !Array.isArray(data.markets) || !data.markets.every(m =>
          m && typeof m.marketCode === 'string' && Number.isSafeInteger(m.declarationVersion) && m.declarationVersion > 0 &&
          ['SELECTED','REVIEW_REQUIRED','ACTIVE','SUSPENDED','UNSUPPORTED'].includes(m.state))) {
        throw new Error(t('creator.invalidMarketState'));
      }
      setMarketDeclarations(data.markets);
      setNotice(t('creator.marketStateRead'));
    } catch (e) { if (isCurrentViewer(owner)) setError(e instanceof Error ? e.message : t('creator.readDeclarationFailed')); }
    finally { if (isCurrentViewer(owner)) setMarketSaving(false); }
  };

  const submitMarketQualification = async (marketCode: string, declarationVersion: number) => {
    if (marketSaving) return;
    const owner = viewerId;
    if (!owner || !isCurrentViewer(owner)) return;
    const evidenceRefs = [...new Set(qualificationEvidenceRefs.split(/[,，\n\s]+/).map(x => x.trim()).filter(Boolean))];
    if (!evidenceRefs.length || evidenceRefs.length > 50 ||
        !evidenceRefs.every(ref => ref.length <= 512 && /^evidence:[A-Za-z0-9:_-]+$/.test(ref))) {
      setError(t('creator.invalidEvidence')); return;
    }
    setMarketSaving(true); setError(''); setNotice('');
    try {
      const r = await submitMyCreatorMarketQualification(
        marketMerchantId.trim(), marketCode, { declarationVersion, evidenceRefs },
        makeKey('market_qualification'), owner,
      );
      if (!isCurrentViewer(owner)) return;
      if (!r.response.ok) throw new Error(message(r, t('creator.qualificationFailed')));
      setMarketDeclarations(current => current.map(m => m.marketCode === marketCode
        ? { ...m, state: 'REVIEW_REQUIRED' } : m));
      setNotice(marketCode + ' · ' + t('creator.qualificationSubmitted'));
    } catch (e) { if (isCurrentViewer(owner)) setError(e instanceof Error ? e.message : t('creator.qualificationFailed')); }
    finally { if (isCurrentViewer(owner)) setMarketSaving(false); }
  };

  const clearEditor = () => {
    setEditing(null); setName(''); setTier('supporter'); setInterval('MONTHLY');
    setPriceMode('FIXED'); setPrice('900'); setMinimumPrice('500'); setSuggestedPrice('900');
    setMaximumPrice('2000'); setOfferKind('STANDARD'); setFoundingCapacity('100');
    setCurrency('USD'); setBenefits('Exclusive member content');
  };
  const editPlan = (p: CreatorPlan) => {
    const mode = p.priceMode ?? 'FIXED';
    setEditing(p); setName(p.name); setTier(p.tier); setInterval(p.billingInterval);
    setPriceMode(mode); setPrice(p.priceMinor == null ? '' : String(p.priceMinor));
    setMinimumPrice(p.minimumPriceMinor == null ? '500' : String(p.minimumPriceMinor));
    setSuggestedPrice(p.suggestedPriceMinor == null ? '900' : String(p.suggestedPriceMinor));
    setMaximumPrice(p.maximumPriceMinor == null ? '2000' : String(p.maximumPriceMinor));
    setOfferKind(p.offerKind ?? 'STANDARD');
    setFoundingCapacity(p.foundingCapacity == null ? '100' : String(p.foundingCapacity));
    setCurrency(p.currency); setBenefits(p.benefits.join('\n'));
  };
  const savePlan = async () => {
    if (saving) return;
    const terms: CreatorPlanTerms = {
      name: name.trim(), tier: tier.trim().toLowerCase(), billingInterval: interval,
      priceMode,
      priceMinor: priceMode === 'FIXED' ? Number(price) : null,
      minimumPriceMinor: priceMode === 'FLEXIBLE' ? Number(minimumPrice) : null,
      suggestedPriceMinor: priceMode === 'FLEXIBLE' ? Number(suggestedPrice) : null,
      maximumPriceMinor: priceMode === 'FLEXIBLE' ? Number(maximumPrice) : null,
      offerKind, foundingCapacity: offerKind === 'FOUNDING' ? Number(foundingCapacity) : null,
      currency: currency.trim().toUpperCase(),
      benefits: benefits.split('\n').map(x => x.trim()).filter(Boolean),
    };
    const owner = viewerId;
    if (!owner || !isCurrentViewer(owner)) return;
    setSaving(true); setError(''); setNotice('');
    try {
      const r = editing
        ? await updateMyCreatorPlan(editing.planId, editing.etag, terms, makeKey('plan_update'), owner)
        : await createMyCreatorPlan(terms, makeKey('plan_create'), owner);
      if (!isCurrentViewer(owner)) return;
      if (!r.response.ok) throw new Error(message(r, t('creator.planSaveFailed')));
      setNotice(editing ? t('creator.planUpdated') : t('creator.planDraftCreated'));
      clearEditor(); await load();
    } catch (e) { if (isCurrentViewer(owner)) setError(e instanceof Error ? e.message : t('creator.planSaveFailed')); }
    finally { if (isCurrentViewer(owner)) setSaving(false); }
  };

  const planAction = (p: CreatorPlan, action: 'publish'|'pause'|'resume'|'retire') => {
    const label = { publish: t('creator.publish'), pause: t('creator.pauseSales'), resume: t('creator.resumeSales'), retire: t('creator.retire') }[action];
    Alert.alert(label + t('creator.planQuestion'), action === 'retire' ? t('creator.retireWarning') : t('creator.newSubscriptionsOnly'),
      [{ text: t('creator.cancel'), style: 'cancel' }, { text: t('creator.confirm'), onPress: () => {
        const owner = viewerId;
        if (!owner || !isCurrentViewer(owner)) return;
        setBusyPlan(p.planId);
        void (async () => {
          try {
            const r = action === 'publish'
              ? await publishMyCreatorPlan(p.planId, p.etag, owner)
              : await changeMyCreatorPlanLifecycle(p.planId, p.etag, action, owner);
            if (!isCurrentViewer(owner)) return;
            if (!r.response.ok) throw new Error(message(r, label + t('creator.actionFailed')));
            setNotice(t('creator.planStatusUpdated')); await load();
          } catch (e) { if (isCurrentViewer(owner)) { setError(e instanceof Error ? e.message : label + t('creator.actionFailed')); await load(); } }
          finally { if (isCurrentViewer(owner)) setBusyPlan(null); }
        })();
      }}]);
  };

  if (authStatus === 'loading' || loading) return <View className="flex-1 items-center justify-center bg-white dark:bg-black"><StatusBar style={dark ? 'light' : 'dark'} /><ActivityIndicator size="large" color={BLUE} /><Text className="mt-3 text-sm text-neutral-500">{t('creator.loading')}</Text></View>;
  if (authStatus !== 'authenticated' || !viewerId) return <View className="flex-1 items-center justify-center bg-white px-6 dark:bg-black"><StatusBar style={dark ? 'light' : 'dark'} /><Text className="mb-4 text-lg font-bold text-neutral-900 dark:text-white">{t('creator.loginToUse')}</Text><Button title={t('creator.login')} onPress={() => router.push(('/login?returnTo=' + encodeURIComponent('/creator-studio')) as never)} /></View>;
  const currentViewerDataReady = loadedViewerId === viewerId;
  const visibleApplication = currentViewerDataReady ? application : null;
  const visiblePlans = currentViewerDataReady ? plans : [];
  const qualified = visibleApplication?.status === 'APPROVED' && visibleApplication.grant_state === 'GRANTED';
  const canApply = !visibleApplication || visibleApplication.status === 'REJECTED';
  return <View className="flex-1 bg-white dark:bg-black">
    <StatusBar style={dark ? 'light' : 'dark'} />
    <View className="flex-row items-center border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
      <Pressable accessibilityRole="button" accessibilityLabel={t('creator.backA11y')} onPress={() => router.back()} className="mr-3 h-10 w-10 items-center justify-center rounded-full"><Feather name="arrow-left" size={21} color={dark ? '#fff' : '#111'} /></Pressable>
      <View className="flex-1"><Text className="text-xl font-extrabold text-neutral-900 dark:text-white">{t('creator.title')}</Text><Text className="text-xs text-neutral-500">{t('creator.subtitle')}</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel={t('creator.refreshA11y')} onPress={() => void load(true)} className="h-10 w-10 items-center justify-center"><Feather name="refresh-cw" size={18} color={dark ? '#ddd' : '#555'} /></Pressable>
    </View>
    <ScrollView className="flex-1" contentContainerStyle={{ padding: 16, paddingBottom: 48 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void load(true)} tintColor={BLUE} />} keyboardShouldPersistTaps="handled">
      {error ? <View className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-900 dark:bg-rose-950/30"><Text className="text-sm leading-6 text-rose-700 dark:text-rose-300">{error}</Text><Pressable onPress={() => void load(true)} className="mt-2 self-start"><Text className="font-bold text-rose-700">{t('creator.retry')}</Text></Pressable></View> : null}
      {notice ? <Text className="mb-4 text-sm font-semibold text-emerald-700 dark:text-emerald-400">{notice}</Text> : null}
      <View className="mb-5 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
        <Text className="text-base font-extrabold text-neutral-900 dark:text-white">{t('creator.creatorEligibility')}</Text>
        {visibleApplication ? <><Text className="mt-2 text-sm text-neutral-700 dark:text-neutral-300">{t('creator.applicationStatus')}: {visibleApplication.status === 'PENDING' ? t('creator.pending') : visibleApplication.status === 'REJECTED' ? t('creator.rejected') : qualified ? t('creator.approvedActive') : t('creator.approvedPendingGrant')}</Text><Text className="mt-1 text-xs text-neutral-500">{t('creator.submittedAt')}{new Intl.DateTimeFormat(localeTag, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(visibleApplication.created_at))}</Text>{visibleApplication.decision_reason ? <Text className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">{t('creator.reviewFeedback')}{visibleApplication.decision_reason}</Text> : null}</> : <Text className="mt-2 text-sm text-neutral-500">{t('creator.applyDescription')}</Text>}
        {canApply ? <>
          <Text className="mb-2 mt-4 text-sm font-bold text-neutral-800 dark:text-neutral-200">{t('creator.creatorType')}</Text>
          <View className="mb-3 flex-row flex-wrap gap-2">{TYPES.map(typeOption => <Pressable key={typeOption[0]} onPress={() => setCreatorType(typeOption[0])} className={'rounded-full border px-3 py-2 ' + (creatorType === typeOption[0] ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-neutral-300 dark:border-neutral-700')}><Text className="text-sm text-neutral-800 dark:text-neutral-200">{t(typeOption[1] as any)}</Text></Pressable>)}</View>
          <Field label={t('creator.statementLabel')} value={statement} onChangeText={setStatement} placeholder={t('creator.statementPlaceholder')} multiline />
          <Button title={saving ? t('creator.submitting') : t('creator.submitApplication')} disabled={saving} onPress={() => void submitApplication()} />
        </> : null}
        {visibleApplication?.status === 'PENDING' ? <Text className="mt-3 text-xs text-neutral-500">{t('creator.pendingHint')}</Text> : null}
        {visibleApplication?.status === 'APPROVED' && !qualified ? <Text className="mt-3 text-xs text-amber-700 dark:text-amber-400">{t('creator.grantPending')}</Text> : null}
      </View>
      {qualified ? <>

        <View className="mb-5 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
          <Text className="text-base font-extrabold text-neutral-900 dark:text-white">{t('creator.marketOnboarding')}</Text>
          <Text className="mt-2 text-xs leading-5 text-neutral-500">{t('creator.marketOnboardingDescription')}</Text>
          <Text className="mb-2 mt-4 text-sm font-bold text-neutral-800 dark:text-neutral-200">{t('creator.merchantType')}</Text>
          <View className="mb-3 flex-row flex-wrap gap-2">{([['INDIVIDUAL',t('creator.individual')],['BUSINESS',t('creator.business')],['BRAND',t('creator.brand')],['ORGANIZATION',t('creator.organization')],['SERVICE_PROVIDER',t('creator.serviceProvider')]] as const).map(x => <Pressable key={x[0]} onPress={() => setMerchantType(x[0])} className={'rounded-full border px-3 py-2 ' + (merchantType === x[0] ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-neutral-300 dark:border-neutral-700')}><Text className="text-sm text-neutral-800 dark:text-neutral-200">{x[1]}</Text></Pressable>)}</View>
          <Field label={t('creator.legalName')} value={merchantDisplayName} onChangeText={setMerchantDisplayName} placeholder={t('creator.registeredName')} />
          <Field label={t('creator.identityReference')} value={identityRef} onChangeText={setIdentityRef} placeholder={t('creator.kybReference')} />
          <Text className="mb-3 text-xs leading-5 text-neutral-500">{t('creator.identitySafety')}</Text>
          <Button title={marketSaving ? t('creator.processing') : t('creator.createMerchant')} disabled={marketSaving || !merchantDisplayName.trim() || !identityRef.trim()} onPress={() => void createMerchantProfile()} />
          <Field label={t('creator.merchantId')} value={marketMerchantId} onChangeText={setMarketMerchantId} placeholder="mrc_…" />
          <Field label={t('creator.sellerCountry')} value={establishmentCountry} onChangeText={setEstablishmentCountry} placeholder="SG" />
          <Text className="mb-2 text-sm font-bold text-neutral-800 dark:text-neutral-200">{t('creator.legalForm')}</Text>
          <View className="mb-3 flex-row flex-wrap gap-2">{([['INDIVIDUAL',t('creator.individual')],['SOLE_PROPRIETOR',t('creator.soleProprietor')],['CORPORATION',t('creator.corporation')],['LLC','LLC'],['PARTNERSHIP',t('creator.partnership')],['NONPROFIT',t('creator.nonprofit')],['OTHER',t('creator.other')]] as const).map(x => <Pressable key={x[0]} onPress={() => setSellerLegalForm(x[0])} className={'rounded-full border px-3 py-2 ' + (sellerLegalForm === x[0] ? 'border-sky-500 bg-sky-50 dark:bg-sky-950/30' : 'border-neutral-300 dark:border-neutral-700')}><Text className="text-sm text-neutral-800 dark:text-neutral-200">{x[1]}</Text></Pressable>)}</View>
          <Field label={t('creator.taxResidence')} value={taxResidenceCountry} onChangeText={setTaxResidenceCountry} placeholder="SG" />
          <Field label={t('creator.marketCodes')} value={marketCodes} onChangeText={setMarketCodes} placeholder="SG, US, US-CA, GB, AU" multiline />
          <Text className="mb-3 text-xs leading-5 text-neutral-500">{t('creator.marketEligibilityNote')}</Text>
          <Button title={marketSaving ? t('creator.submittingMarket') : t('creator.submitMarkets')} disabled={marketSaving || !marketMerchantId.trim() || !establishmentCountry.trim() || !taxResidenceCountry.trim() || !marketCodes.trim()} onPress={() => void submitMarketDeclaration()} />
          <View className="mt-3">
            <Button title={marketSaving ? t('creator.reading') : t('creator.readMarkets')} secondary disabled={marketSaving || !marketMerchantId.trim()} onPress={() => void refreshMarketDeclarations()} />
          </View>
          {marketDeclarations.length ? <>
            <Text className="mb-2 mt-4 text-sm font-bold text-neutral-800 dark:text-neutral-200">{t('creator.marketQualifications')}</Text>
            <Text className="mb-2 text-xs leading-5 text-neutral-500">{t('creator.evidenceInstructions')}</Text>
            <Field label={t('creator.evidenceLabel')} value={qualificationEvidenceRefs} onChangeText={setQualificationEvidenceRefs} placeholder="evidence:provider:case-reference" multiline />
            {marketDeclarations.map(m => <View key={m.marketCode} className="mb-2 rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
              <View className="mb-2 flex-row items-center justify-between">
                <Text className="text-sm font-bold text-neutral-900 dark:text-white">{m.marketCode}</Text>
                <Text className="text-xs text-neutral-500">{({SELECTED:t('creator.selected'),REVIEW_REQUIRED:t('creator.reviewRequired'),ACTIVE:t('creator.active'),SUSPENDED:t('creator.suspended'),UNSUPPORTED:t('creator.unsupported')} as const)[m.state]}</Text>
              </View>
              <Button title={marketSaving ? t('creator.submittingMarket') : t('creator.submitMarketQualification')}
                disabled={marketSaving || m.state !== 'SELECTED' || !qualificationEvidenceRefs.trim()}
                onPress={() => void submitMarketQualification(m.marketCode, m.declarationVersion)} />
            </View>)}
          </> : null}
        </View>
        <Text className="mb-1 text-lg font-extrabold text-neutral-900 dark:text-white">{t('creator.membershipPlans')}</Text>
        <Text className="mb-4 text-xs leading-5 text-neutral-500">{t('creator.pricingDescription')}</Text>
        <View className="mb-5 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
          <Text className="mb-3 text-base font-bold text-neutral-900 dark:text-white">{editing ? t('creator.editPlan') : t('creator.createPlan')}</Text>
          <Field label={t('creator.planName')} value={name} onChangeText={setName} placeholder="Supporter" />
          <Field label={t('creator.planTier')} value={tier} onChangeText={setTier} placeholder="supporter" />
          <View className="mb-3 flex-row gap-2"><Button title={interval === 'MONTHLY' ? t('creator.monthlySelected') : t('creator.monthly')} secondary={interval !== 'MONTHLY'} onPress={() => setInterval('MONTHLY')} /><Button title={interval === 'YEARLY' ? t('creator.yearlySelected') : t('creator.yearly')} secondary={interval !== 'YEARLY'} onPress={() => setInterval('YEARLY')} /></View>
          <Text className="mb-2 text-sm font-bold text-neutral-800 dark:text-neutral-200">{t('creator.pricingMode')}</Text>
          <View className="mb-3 flex-row gap-2">
            <Button title={priceMode === 'FIXED' ? t('creator.fixedSelected') : t('creator.fixedPrice')} secondary={priceMode !== 'FIXED'} onPress={() => setPriceMode('FIXED')} />
            <Button title={priceMode === 'FLEXIBLE' ? t('creator.flexibleSelected') : t('creator.flexiblePrice')} secondary={priceMode !== 'FLEXIBLE'} onPress={() => setPriceMode('FLEXIBLE')} />
          </View>
          {priceMode === 'FIXED'
            ? <Field label={t('creator.priceMinor')} value={price} onChangeText={setPrice} placeholder="900" numeric />
            : <>
                <Field label={t('creator.minimumPrice')} value={minimumPrice} onChangeText={setMinimumPrice} placeholder="500" numeric />
                <Field label={t('creator.suggestedPrice')} value={suggestedPrice} onChangeText={setSuggestedPrice} placeholder="900" numeric />
                <Field label={t('creator.maximumPrice')} value={maximumPrice} onChangeText={setMaximumPrice} placeholder="2000" numeric />
                <Text className="mb-3 text-xs text-neutral-500">{t('creator.flexiblePriceHint')}</Text>
              </>}
          <Text className="mb-2 text-sm font-bold text-neutral-800 dark:text-neutral-200">{t('creator.planType')}</Text>
          <View className="mb-3 flex-row gap-2">
            <Button title={offerKind === 'STANDARD' ? t('creator.standardSelected') : t('creator.standard')} secondary={offerKind !== 'STANDARD'} disabled={editing?.offerKind === 'FOUNDING'} onPress={() => setOfferKind('STANDARD')} />
            <Button title={offerKind === 'FOUNDING' ? t('creator.foundingSelected') : t('creator.founding')} secondary={offerKind !== 'FOUNDING'} onPress={() => setOfferKind('FOUNDING')} />
          </View>
          {offerKind === 'FOUNDING' ? <>
            <Field label={t('creator.foundingCapacity')} value={foundingCapacity} onChangeText={setFoundingCapacity} placeholder="100" numeric disabled={editing?.offerKind === 'FOUNDING'} />
            {editing?.offerKind === 'FOUNDING' ? <Text className="mb-3 text-xs text-neutral-500">{t('creator.foundingLocked')}</Text> : null}
          </> : null}
          <Field label={t('creator.currency')} value={currency} onChangeText={setCurrency} placeholder="USD" />
          <Field label={t('creator.benefits')} value={benefits} onChangeText={setBenefits} placeholder={t('creator.defaultBenefits')} multiline />
          <View className="flex-row gap-2"><View className="flex-1"><Button title={saving ? t('creator.saving') : editing ? t('creator.saveChanges') : t('creator.createDraft')}
            disabled={saving || !name.trim() ||
              (priceMode === 'FIXED' ? !/^\d+$/.test(price) || Number(price) < (offerKind === 'FOUNDING' ? 1 : 0) :
                !/^\d+$/.test(minimumPrice) || !/^\d+$/.test(suggestedPrice) || !/^\d+$/.test(maximumPrice) ||
                Number(minimumPrice) < 1 || Number(minimumPrice) > Number(suggestedPrice) || Number(suggestedPrice) > Number(maximumPrice) || Number(maximumPrice) > 2147483647) ||
              (offerKind === 'FOUNDING' && (!/^\d+$/.test(foundingCapacity) || Number(foundingCapacity) < 1 || Number(foundingCapacity) > 2147483647))}
            onPress={() => void savePlan()} /></View>{editing ? <Button title={t('creator.cancelEdit')} secondary disabled={saving} onPress={clearEditor} /> : null}</View>
        </View>
        {visiblePlans.length ? visiblePlans.map(p => <View key={p.planId} className="mb-3 rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-800 dark:bg-neutral-950">
          <View className="flex-row items-start justify-between"><View className="flex-1"><Text className="text-lg font-extrabold text-neutral-900 dark:text-white">{p.name}</Text><Text className="mt-1 text-xs text-neutral-500">{p.tier} · {p.billingInterval === 'MONTHLY' ? t('creator.monthly') : t('creator.yearly')}</Text></View><Text className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-bold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{({DRAFT:t('creator.draft'),ACTIVE:t('creator.onSale'),PAUSED:t('creator.suspended'),RETIRED:t('creator.retired')} as const)[p.status]}</Text></View>
          <Text className="mt-3 text-xl font-extrabold text-neutral-900 dark:text-white">
            {p.priceMode === 'FLEXIBLE'
              ? priceLabel(p.minimumPriceMinor ?? 0, p.currency, localeTag) + ' – ' + priceLabel(p.maximumPriceMinor ?? 0, p.currency, localeTag)
              : priceLabel(p.priceMinor ?? 0, p.currency, localeTag)}
          </Text>
          {p.priceMode === 'FLEXIBLE' ? <Text className="mt-1 text-xs text-neutral-500">{t('creator.suggestion')}{priceLabel(p.suggestedPriceMinor ?? 0, p.currency, localeTag)}</Text> : null}
          {p.offerKind === 'FOUNDING' ? <Text className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-400">{t('creator.foundingCapacityPrefix')}{p.foundingCapacity}</Text> : null}
          {p.benefits.map(b => <Text key={b} className="mt-2 text-sm text-neutral-600 dark:text-neutral-300">• {b}</Text>)}
          <View className="mt-4 flex-row flex-wrap gap-2"><Button title={t('creator.edit')} secondary disabled={busyPlan === p.planId || p.status === 'RETIRED'} onPress={() => editPlan(p)} />{p.status === 'DRAFT' ? <Button title={t('creator.publish')} disabled={busyPlan === p.planId} onPress={() => planAction(p,'publish')} /> : null}{p.status === 'ACTIVE' ? <Button title={t('creator.pauseSales')} secondary disabled={busyPlan === p.planId} onPress={() => planAction(p,'pause')} /> : null}{p.status === 'PAUSED' ? <Button title={t('creator.resumeSales')} disabled={busyPlan === p.planId} onPress={() => planAction(p,'resume')} /> : null}{p.status !== 'RETIRED' ? <Button title={t('creator.retire')} secondary disabled={busyPlan === p.planId} onPress={() => planAction(p,'retire')} /> : null}</View>
        </View>) : <View className="rounded-2xl bg-neutral-50 p-5 dark:bg-neutral-900"><Text className="text-center text-sm text-neutral-500">{t('creator.emptyPlans')}</Text></View>}
      </> : null}
    </ScrollView>
  </View>;
}
