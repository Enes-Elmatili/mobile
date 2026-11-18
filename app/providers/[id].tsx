import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ActivityIndicator, ScrollView, Platform, StatusBar, Image, Modal, Pressable,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { translateCategory } from '@/lib/categoryLabel';
import { api } from '@/lib/api';
import type { ProviderSummary } from '@/lib/types';
import { devError } from '@/lib/logger';
import { useAppTheme, FONTS, COLORS } from '@/hooks/use-app-theme';
import { PulseDot } from '@/components/ui/PulseDot';
import IconBtn from '@/components/ui/IconBtn';
import { resolveAvatarUrl } from '@/lib/avatarUrl';
import { cleanName } from '@/lib/displayName';
import { goBack } from '@/lib/nav/back';
import { PressScale } from '@/components/ui/PressScale';
import { BookSpread, useSheetFrame, useSplitPane, debugSnapshot } from '@/lib/layout';

// ── Types ─────────────────────────────────────────────────────────────────────

interface Review {
  id: string;
  clientId: string;
  rating: number;
  comment?: string;
  createdAt: string;
  client?: { name?: string; email?: string };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function Stars({ rating, size = 14 }: { rating: number; size?: number }) {
  const theme = useAppTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map(i => (
        <Feather
          key={i}
          name="star"
          size={size}
          color={i <= Math.round(rating) ? COLORS.amber : theme.textDisabled}
        />
      ))}
    </View>
  );
}

function timeAgo(iso: string, t: TFunction): string {
  const diff = Date.now() - new Date(iso).getTime();
  const d = Math.floor(diff / 86_400_000);
  if (d <= 0)  return t('providers.ago_today');
  if (d === 1) return t('providers.ago_yesterday');
  if (d < 30)  return t('providers.ago_days', { count: d });
  const m = Math.floor(d / 30);
  if (m < 12)  return t('providers.ago_months', { count: m });
  return t('providers.ago_years', { count: Math.floor(m / 12) });
}

/** Les avis des autres clients ne montrent que « Prénom N. », jamais le nom complet. */
function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.` : parts[0];
}

const DATE_LOCALES: Record<string, string> = { fr: 'fr-BE', nl: 'nl-BE', en: 'en-GB', pl: 'pl-PL' };

function avatarInitials(name?: string): string {
  if (!name) return '?';
  return name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase();
}

// ── Review card ───────────────────────────────────────────────────────────────

function ReviewCard({ review }: { review: Review }) {
  const theme = useAppTheme();
  const { t } = useTranslation();
  const clientName = shortName(cleanName(review.client?.name, { email: review.client?.email, fallback: t('providers.client_fallback') }));
  const initials   = avatarInitials(clientName);

  return (
    <View style={[rv.card, { backgroundColor: theme.cardBg, borderColor: theme.borderLight }]}>
      <View style={rv.row}>
        <View style={[rv.avatar, { backgroundColor: theme.heroBg }]}>
          <Text style={[rv.avatarText, { color: theme.heroText, fontFamily: FONTS.sansMedium }]}>{initials}</Text>
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={[rv.name, { color: theme.textAlt, fontFamily: FONTS.sansMedium }]} numberOfLines={1}>{clientName}</Text>
          <Stars rating={review.rating} size={12} />
        </View>
        <Text style={[rv.date, { color: theme.textMuted, fontFamily: FONTS.mono }]}>{timeAgo(review.createdAt, t)}</Text>
      </View>
      {!!review.comment && (
        <Text style={[rv.comment, { color: theme.textSub, fontFamily: FONTS.sans }]}>{review.comment}</Text>
      )}
    </View>
  );
}

const rv = StyleSheet.create({
  card: {
    borderRadius: 18,
    padding: 14,
    gap: 10,
    borderWidth: 1,
  },
  row:  { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 30, height: 30, borderRadius: 15,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarText: { fontSize: 11 },
  name:    { fontSize: 13 },
  date:    { fontSize: 11 },
  comment: { fontSize: 13, lineHeight: 19 },
});

// ── Main Screen ───────────────────────────────────────────────────────────────

export default function ProviderDetailScreen() {
  const router = useRouter();
  const { t, i18n } = useTranslation();
  const theme  = useAppTheme();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [provider, setProvider]     = useState<Partial<ProviderSummary> | null>(null);
  const [reviews,  setReviews]      = useState<Review[]>([]);
  const [loading,  setLoading]      = useState(true);
  const [showAll,  setShowAll]      = useState(false);
  const [busyModal, setBusyModal]   = useState(false);
  const [ctaLoading, setCtaLoading] = useState(false);
  // Duo déplié : qui (identité, chiffres) à gauche du pli, le détail et
  // l'action à droite. La carte « pas dispo » se pose sur une seule page.
  const isSplit = useSplitPane();
  const modalFrame = useSheetFrame({ modal: true });

  useEffect(() => {
    if (!id) return;
    Promise.all([
      api.providers.get(id),
      api.ratings.list(id),
    ]).then(([provRes, ratingsRes]) => {
      // Backend renvoie { success, provider } — déballer correctement
      setProvider(provRes?.provider ?? provRes?.data ?? provRes);
      const list = ratingsRes?.data ?? ratingsRes;
      setReviews(Array.isArray(list) ? list : list?.reviews ?? []);
    }).catch(err => {
      devError('[ProviderDetail]', err);
    }).finally(() => setLoading(false));
  }, [id]);

  // ── Callbacks (déclarés AVANT les early returns pour respecter Rules of Hooks) ──
  // firstName est calculé ici (accepte provider null) pour rester avant les returns.
  const firstNameCb = cleanName(provider?.name).split(' ')[0];

  const handleRequestProvider = useCallback(async () => {
    if (!id) return;
    setCtaLoading(true);
    try {
      const av = await api.providers.availability(id);
      if (av?.available) {
        router.push({
          pathname: '/request/NewRequestStepper',
          params: { preferredProviderId: id, preferredProviderName: firstNameCb },
        });
      } else {
        setBusyModal(true);
      }
    } catch (err) {
      devError('[providers/[id]] availability', err);
      router.push('/request/NewRequestStepper');
    } finally {
      setCtaLoading(false);
    }
  }, [id, firstNameCb, router]);

  const handleScheduleWithProvider = useCallback(() => {
    setBusyModal(false);
    router.push({
      pathname: '/request/NewRequestStepper',
      params: { preferredProviderId: id, preferredProviderName: firstNameCb, forceScheduled: '1' },
    });
  }, [id, firstNameCb, router]);

  const handleFindOther = useCallback(() => {
    setBusyModal(false);
    router.push('/request/NewRequestStepper');
  }, [router]);

  if (loading) {
    return (
      <SafeAreaView style={[s.center, { backgroundColor: theme.bg }]}>
        <StatusBar barStyle={theme.statusBar} />
        <ActivityIndicator size="large" color={theme.accent} />
      </SafeAreaView>
    );
  }

  if (!provider) {
    const notFound = (
      <>
        <Feather name="alert-circle" size={56} color={theme.textMuted} />
        <Text style={[s.errorText, { color: theme.textMuted, fontFamily: FONTS.sans }]}>{t('providers.not_found')}</Text>
        <PressScale accessibilityRole="button" style={[s.backBtnFallback, { backgroundColor: theme.accent }]} onPress={() => { goBack(router, '/(tabs)/dashboard'); }}>
          <Text style={[s.backBtnFallbackText, { color: theme.accentText, fontFamily: FONTS.sansMedium }]}>{t('common.back')}</Text>
        </PressScale>
      </>
    );
    // Duo déplié : le message tient dans la page gauche, jamais sur le pli.
    if (isSplit) {
      return (
        <SafeAreaView style={[s.root, { backgroundColor: theme.bg }]}>
          <StatusBar barStyle={theme.statusBar} />
          <BookSpread left={<View style={s.center}>{notFound}</View>} right={null} />
        </SafeAreaView>
      );
    }
    return (
      <SafeAreaView style={[s.center, { backgroundColor: theme.bg }]}>
        <StatusBar barStyle={theme.statusBar} />
        {notFound}
      </SafeAreaView>
    );
  }

  const avgRating    = provider.avgRating ?? 0;
  const totalRatings = provider.totalRatings ?? reviews.length;
  const jobsDone     = provider.jobsCompleted ?? 0;
  const isOnline     = provider.status === 'ONLINE' || provider.status === 'READY';
  const isVerified   = provider.validationStatus === 'ACTIVE';
  const providerName = cleanName(provider.name);
  const initials     = avatarInitials(providerName);
  const displayedReviews = showAll ? reviews : reviews.slice(0, 3);
  const totalRequests = provider.totalRequests ?? 0;
  const acceptRate   = totalRequests > 0
    ? Math.round((Number(provider.acceptedRequests) / totalRequests) * 100)
    : null;
  const memberSince  = provider.createdAt
    ? new Date(provider.createdAt).toLocaleDateString(DATE_LOCALES[i18n.language] ?? 'en-GB', { month: 'long', year: 'numeric' })
    : null;
  const avatarUri = resolveAvatarUrl(provider.avatarUrl);

  // Build subtitle parts: category, experience, city
  const subtitleParts: string[] = [];
  if (provider.categories?.[0]?.name) subtitleParts.push(translateCategory(t, provider.categories[0]).toUpperCase());
  if (memberSince) subtitleParts.push(t('providers.since', { date: memberSince }).toUpperCase());
  if (provider.city) subtitleParts.push(provider.city.toUpperCase());
  const subtitleText = subtitleParts.join(' \u00B7 ');

  // Build stat strip items
  const statItems: { label: string; value: string | number; unit?: string }[] = [
    { label: t('providers.rating').toUpperCase(), value: avgRating > 0 ? avgRating.toFixed(1) : '-', unit: '/5' },
    { label: t('providers.missions').toUpperCase(), value: jobsDone },
  ];
  if (acceptRate !== null) {
    // Taux d'acceptation réel (acceptedRequests/totalRequests) — pas de la ponctualité
    statItems.push({ label: t('providers.acceptance').toUpperCase(), value: acceptRate, unit: '%' });
  }
  // Response time placeholder — show if available
  if (provider.avgResponseMin) {
    statItems.push({ label: t('providers.response').toUpperCase(), value: provider.avgResponseMin, unit: 'min' });
  }

  // First name for CTA (déjà calculé en `firstNameCb` plus haut, on le réutilise)
  const firstName = firstNameCb;

  // ── Les blocs de la fiche, assemblés selon la disposition ──
  const backBtn = (
        <IconBtn
          icon="chevron-left"
          accessibilityLabel={t('common.back')}
          onPress={() => { goBack(router, '/(tabs)/dashboard'); }}
        />
  );
  const headerLabel = (
        <Text style={[s.headerTitle, { color: theme.textMuted, fontFamily: FONTS.mono }]}>{t('providers.provider_label').toUpperCase()}</Text>
  );

  const identityBlock = (
        /* Avatar + Name + Subtitle */
        <View style={s.identitySection}>
          {/* Centered avatar 80px with verified overlay */}
          <View style={s.avatarOuter}>
            {avatarUri ? (
              <Image source={{ uri: avatarUri }} style={[s.avatarImg, { borderColor: theme.borderLight }]} />
            ) : (
              <View style={[s.avatarWrap, { backgroundColor: theme.heroBg }]}>
                <Text style={[s.avatarText, { color: theme.heroText, fontFamily: FONTS.bebas, includeFontPadding: false }]}>{initials}</Text>
              </View>
            )}
            {isVerified && (
              <View style={[s.verifiedOverlay, { backgroundColor: COLORS.greenBrand, borderColor: theme.bg }]}>
                <Feather name="check" size={10} color="#fff" />
              </View>
            )}
            {isOnline && (
              <View style={[s.onlineDotWrap, { borderColor: theme.bg }]}>
                <PulseDot size={10} />
              </View>
            )}
          </View>

          {/* Name — Bebas 34px centered */}
          <Text style={[s.name, { color: theme.textAlt, fontFamily: FONTS.bebas, includeFontPadding: false }]}>{providerName}</Text>

          {/* Subtitle — mono 11px, textMuted, letterSpacing 1 */}
          {subtitleText.length > 0 && (
            <Text style={[s.subtitle, { color: theme.textMuted, fontFamily: FONTS.mono }]}>{subtitleText}</Text>
          )}

          {/* Badges row */}
          <View style={s.badgesRow}>
            {isVerified && (
              <View style={[s.badge, { backgroundColor: 'rgba(21,193,110,0.10)' }]}>
                <Feather name="shield" size={11} color={theme.greenText} />
                <Text style={[s.badgeText, { color: theme.greenText, fontFamily: FONTS.mono }]}>{t('providers.verified').toUpperCase()}</Text>
              </View>
            )}
            {avgRating > 0 && (
              <View style={[s.badge, { backgroundColor: 'rgba(245,158,11,0.10)' }]}>
                <Feather name="star" size={11} color={COLORS.amber} />
                <Text style={[s.badgeText, { color: COLORS.amber, fontFamily: FONTS.mono }]}>{avgRating.toFixed(1)}</Text>
              </View>
            )}
            {!!provider.languages?.length && (
              <View style={[s.badge, { backgroundColor: theme.surface }]}>
                <Feather name="globe" size={11} color={theme.textSub} />
                <Text style={[s.badgeText, { color: theme.textSub, fontFamily: FONTS.mono, flexShrink: 1 }]} numberOfLines={1}>{provider.languages.join(', ').toUpperCase()}</Text>
              </View>
            )}
          </View>
        </View>
  );

  const statsBlock = (
        /* Stats card — Card wrapping StatStrip-style layout */
        <View style={[s.card, { backgroundColor: theme.cardBg, borderColor: theme.borderLight }]}>
          <View style={s.statsRow}>
            {statItems.map((item, i) => (
              <React.Fragment key={i}>
                {i > 0 && <View style={[s.statDivider, { backgroundColor: theme.borderLight }]} />}
                <View style={s.stat}>
                  <Text style={[s.statLabel, { color: theme.textMuted, fontFamily: FONTS.mono }]}>{item.label}</Text>
                  <View style={s.statValueRow}>
                    <Text style={[s.statValue, { color: theme.text, fontFamily: FONTS.bebas, includeFontPadding: false }]}>{item.value}</Text>
                    {item.unit ? (
                      <Text style={[s.statUnit, { color: theme.textSub, fontFamily: FONTS.mono }]}>{item.unit}</Text>
                    ) : null}
                  </View>
                </View>
              </React.Fragment>
            ))}
          </View>
        </View>
  );

  const aboutBlock = (
        /* About section */
        provider.description ? (
          <View style={s.sectionWrap}>
            <View style={s.sectionHeaderRow}>
              <Text style={[s.sectionTitle, { color: theme.textMuted, fontFamily: FONTS.mono }]}>{t('providers.about').toUpperCase()}</Text>
            </View>
            <View style={[s.card, { backgroundColor: theme.cardBg, borderColor: theme.borderLight }]}>
              <Text style={[s.desc, { color: theme.textSub, fontFamily: FONTS.sans }]}>{provider.description}</Text>
            </View>
          </View>
        ) : null
  );

  const specialtiesBlock = (
        /* Specialties section */
        !!provider.categories?.length && (
          <View style={s.sectionWrap}>
            <View style={s.sectionHeaderRow}>
              <Text style={[s.sectionTitle, { color: theme.textMuted, fontFamily: FONTS.mono }]}>{t('providers.specialties').toUpperCase()}</Text>
            </View>
            <View style={[s.card, { backgroundColor: theme.cardBg, borderColor: theme.borderLight }]}>
              <View style={s.chips}>
                {provider.categories.map((cat) => (
                  <View key={cat.id} style={[s.chip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                    <Text style={[s.chipText, { color: theme.textSub, fontFamily: FONTS.sansMedium }]}>{translateCategory(t, cat)}</Text>
                  </View>
                ))}
              </View>
            </View>
          </View>
        )
  );

  const reviewsBlock = (
        /* Reviews section */
        <View style={s.sectionWrap}>
          <View style={s.sectionHeaderRow}>
            <Text style={[s.sectionTitle, { color: theme.textMuted, fontFamily: FONTS.mono }]}>
              {t('providers.reviews').toUpperCase()}
            </Text>
            {totalRatings > 0 && (
              <Text style={[s.sectionAction, { color: theme.textSub, fontFamily: FONTS.sansMedium }]}>
                {t('providers.total_reviews', { count: totalRatings })}
              </Text>
            )}
          </View>

          {reviews.length === 0 ? (
            <View style={[s.card, { backgroundColor: theme.cardBg, borderColor: theme.borderLight }]}>
              <View style={s.emptyReviews}>
                <Feather name="message-circle" size={32} color={theme.textDisabled} />
                <Text style={[s.emptyReviewsText, { color: theme.textMuted, fontFamily: FONTS.sans }]}>{t('providers.no_reviews')}</Text>
              </View>
            </View>
          ) : (
            <View style={{ gap: 10 }}>
              {displayedReviews.map(review => (
                <ReviewCard key={review.id} review={review} />
              ))}
              {reviews.length > 3 && !showAll && (
                <PressScale accessibilityRole="button"
                  style={[s.seeAllBtn, { backgroundColor: theme.surface }]}
                  onPress={() => setShowAll(true)}
                >
                  <Text style={[s.seeAllText, { color: theme.textSub, fontFamily: FONTS.sansMedium }]}>
                    {t('providers.see_all_reviews')} ({t('providers.see_more_count', { count: reviews.length - 3 })})
                  </Text>
                  <Feather name="chevron-down" size={14} color={theme.textSub} />
                </PressScale>
              )}
            </View>
          )}
        </View>
  );

  const ctaBlock = (
      /* Bottom CTA — full width accent button */
      <View style={[s.ctaWrap, { borderTopColor: theme.borderLight, backgroundColor: theme.bg }, isSplit && s.ctaWrapPage]}>
        <PressScale accessibilityRole="button"
          style={[s.ctaBtn, { backgroundColor: theme.accent }, ctaLoading && { opacity: 0.6 }]}
          onPress={handleRequestProvider}
          disabled={ctaLoading}
        >
          {ctaLoading ? (
            <ActivityIndicator color={theme.accentText} />
          ) : (
            <>
              <Text style={[s.ctaText, { color: theme.accentText, fontFamily: FONTS.bebas, includeFontPadding: false }]}>
                {t('providers.request_cta', { name: firstName })}
              </Text>
              <Feather name="arrow-right" size={18} color={theme.accentText} />
            </>
          )}
        </PressScale>
      </View>
  );

  return (
    <SafeAreaView style={[s.root, { backgroundColor: theme.bg }]}>
      <StatusBar barStyle={theme.statusBar} />

      {isSplit ? (
        // Duo déplié : page gauche = en-tête, identité, chiffres ; page droite
        // = à propos, spécialités, avis, et le CTA épinglé au pied de la page.
        <BookSpread
          left={
            <View style={s.root}>
              <View style={[s.header, s.headerPage, { borderBottomColor: theme.borderLight }]}>
                {backBtn}
                {headerLabel}
              </View>
              <ScrollView contentContainerStyle={[s.scroll, s.scrollPage]} showsVerticalScrollIndicator={false}>
                {identityBlock}
                {statsBlock}
              </ScrollView>
            </View>
          }
          right={
            <View style={s.root}>
              <ScrollView contentContainerStyle={[s.scroll, s.scrollPage]} showsVerticalScrollIndicator={false}>
                {aboutBlock}
                {specialtiesBlock}
                {reviewsBlock}
              </ScrollView>
              {ctaBlock}
            </View>
          }
        />
      ) : (
        <>
      {/* Header — IconBtn chevron-left + PRESTATAIRE */}
      <View style={[s.header, { borderBottomColor: theme.borderLight }]}>
        {backBtn}
        {headerLabel}
        {/* Spacer symétrique (l'ancien bouton "…" sans action a été retiré) */}
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={s.scroll} showsVerticalScrollIndicator={false}>
        {identityBlock}
        {statsBlock}
        {aboutBlock}
        {specialtiesBlock}
        {reviewsBlock}
      </ScrollView>

      {ctaBlock}
        </>
      )}

      {/* Modal — provider BUSY/OFFLINE. Sur le Duo déplié, la carte tient sur une page (useSheetFrame). */}
      <Modal onShow={() => debugSnapshot('modal-busy')} visible={busyModal} transparent animationType="fade" onRequestClose={() => setBusyModal(false)} statusBarTranslucent navigationBarTranslucent>
        <Pressable style={s.modalBackdrop} onPress={() => setBusyModal(false)}>
          <View style={[s.modalFrame, modalFrame]}>
          <PressScale style={[s.modalCard, { backgroundColor: theme.cardBg, borderColor: theme.borderLight }]} onPress={(e) => e.stopPropagation()}>
            <View style={[s.modalIconCircle, { backgroundColor: theme.surface }]}>
              <Feather name="clock" size={24} color={theme.textSub} />
            </View>
            <Text style={[s.modalTitle, { color: theme.text, fontFamily: FONTS.bebas, includeFontPadding: false }]}>
              {t('providers.busy_title', { name: firstName })}
            </Text>
            <Text style={[s.modalBody, { color: theme.textSub, fontFamily: FONTS.sans }]}>
              {t('providers.busy_body', { name: firstName })}
            </Text>

            <PressScale accessibilityRole="button"
              style={[s.modalPrimary, { backgroundColor: theme.accent }]}
              onPress={handleScheduleWithProvider}
            >
              <Feather name="calendar" size={18} color={theme.accentText} />
              <Text style={[s.modalPrimaryText, { color: theme.accentText, fontFamily: FONTS.sansMedium }]}>
                {t('providers.busy_schedule', { name: firstName })}
              </Text>
            </PressScale>

            <PressScale accessibilityRole="button"
              style={[s.modalSecondary, { borderColor: theme.borderLight }]}
              onPress={handleFindOther}
            >
              <Text style={[s.modalSecondaryText, { color: theme.text, fontFamily: FONTS.sansMedium }]}>
                {t('providers.busy_find_other')}
              </Text>
            </PressScale>

            <PressScale accessibilityRole="button" onPress={() => setBusyModal(false)} style={{ paddingVertical: 8 }}>
              <Text style={[s.modalCancel, { color: theme.textMuted, fontFamily: FONTS.sans }]}>{t('common.cancel')}</Text>
            </PressScale>
          </PressScale>
          </View>
        </Pressable>
      </Modal>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const s = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },

  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 20, paddingVertical: 14,
    borderBottomWidth: 1,
  },
  headerTitle: { fontSize: 11, letterSpacing: 1 },
  // Duo déplié : l'en-tête en haut de la page gauche, libellé calé à côté du retour.
  headerPage: { justifyContent: 'flex-start', gap: 12, paddingTop: 12 },

  scroll: { padding: 16, gap: 16, paddingBottom: 24 },
  scrollPage: { paddingHorizontal: 20 },

  // ── Identity section (no card bg — sits directly on bg) ──
  identitySection: {
    alignItems: 'center', gap: 8,
    paddingTop: 8, paddingBottom: 4,
  },
  avatarOuter: { position: 'relative', marginBottom: 4 },
  avatarWrap: {
    width: 80, height: 80, borderRadius: 40,
    alignItems: 'center', justifyContent: 'center',
  },
  avatarImg: {
    width: 80, height: 80, borderRadius: 40,
    borderWidth: 2,
  },
  avatarText: { fontSize: 28, letterSpacing: 1 },
  verifiedOverlay: {
    position: 'absolute', bottom: 0, right: 0,
    width: 22, height: 22, borderRadius: 11,
    alignItems: 'center', justifyContent: 'center',
    borderWidth: 2.5,
  },
  onlineDotWrap: {
    position: 'absolute', top: 0, right: 0,
    width: 16, height: 16, borderRadius: 8,
    alignItems: 'center', justifyContent: 'center',
    backgroundColor: 'transparent',
    borderWidth: 2.5,
  },
  name: { fontSize: 34, letterSpacing: 0.4, textAlign: 'center' },
  subtitle: { fontSize: 11, letterSpacing: 1, textAlign: 'center' },

  // ── Badges row ──
  badgesRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 4 },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    borderRadius: 8,
    paddingHorizontal: 8, paddingVertical: 5,
  },
  badgeText: { fontSize: 10.5, letterSpacing: 0.5 },

  // ── Card (shared) ──
  card: {
    borderRadius: 18, padding: 16,
    borderWidth: 1,
    shadowColor: '#000', shadowOpacity: 0.03,
    shadowOffset: { width: 0, height: 1 }, shadowRadius: 4,
    ...Platform.select({ android: { elevation: 1 } }),
  },

  // ── Stats ──
  statsRow: { flexDirection: 'row', alignItems: 'stretch' },
  stat: { flex: 1, paddingHorizontal: 4 },
  statLabel: {
    fontSize: 10.5, letterSpacing: 0.8,
    textTransform: 'uppercase' as const,
    marginBottom: 4,
  },
  statValueRow: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  statValue: { fontSize: 24, lineHeight: 24 },
  statUnit: { fontSize: 11 },
  statDivider: { width: 1, marginVertical: 4 },

  // ── Section layout ──
  sectionWrap: { gap: 10 },
  sectionHeaderRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  sectionTitle: { fontSize: 11, letterSpacing: 1.2, textTransform: 'uppercase' as const },
  sectionAction: { fontSize: 12 },

  // ── About ──
  desc: { fontSize: 14, lineHeight: 21 },

  // ── Chips (specialties) ──
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 9,
    borderWidth: 1,
  },
  chipText: { fontSize: 13 },

  // ── Reviews ──
  emptyReviews: { alignItems: 'center', paddingVertical: 24, gap: 8 },
  emptyReviewsText: { fontSize: 14 },

  seeAllBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    paddingVertical: 12, borderRadius: 12,
  },
  seeAllText: { fontSize: 13 },

  // ── Bottom CTA ──
  ctaWrap: {
    paddingHorizontal: 16, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 8 : 16,
    borderTopWidth: 1,
  },
  ctaWrapPage: { paddingHorizontal: 20 },
  ctaBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    paddingVertical: 14, borderRadius: 100,
    width: '100%',
  },
  ctaText: { fontSize: 28, letterSpacing: 0.5 },

  // ── Error state ──
  errorText: { fontSize: 16, marginTop: 12 },
  backBtnFallback: {
    marginTop: 20,
    paddingHorizontal: 24, paddingVertical: 12, borderRadius: 12,
  },
  backBtnFallbackText: { fontSize: 15 },

  // ── Modal busy ──
  modalBackdrop: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: 24,
  },
  // Cadre de la carte : toute la largeur sur iPhone, une seule page sur le Duo.
  modalFrame: { alignSelf: 'stretch', alignItems: 'center' },
  modalCard: {
    width: '100%', maxWidth: 380,
    borderRadius: 20, borderWidth: 1,
    paddingHorizontal: 22, paddingVertical: 22,
    alignItems: 'center', gap: 12,
  },
  modalIconCircle: {
    width: 52, height: 52, borderRadius: 26,
    alignItems: 'center', justifyContent: 'center',
    marginBottom: 4,
  },
  modalTitle: { fontSize: 28, letterSpacing: 0.4, textAlign: 'center' },
  modalBody: { fontSize: 13, lineHeight: 19, textAlign: 'center', marginBottom: 8 },
  modalPrimary: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    width: '100%', paddingVertical: 13, borderRadius: 12,
  },
  modalPrimaryText: { fontSize: 15 },
  modalSecondary: {
    width: '100%', paddingVertical: 13, borderRadius: 12,
    borderWidth: 1.5,
    alignItems: 'center', justifyContent: 'center',
  },
  modalSecondaryText: { fontSize: 15 },
  modalCancel: { fontSize: 13 },
});
