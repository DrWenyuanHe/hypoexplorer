// Every view App renders outside the landing hub, each in its own chunk.
//
// The hub stays in the entry bundle: it is the default route and must paint
// without waiting on a second request. Everything here downloads when it is
// first rendered, or earlier when App warms the likely next view (see
// preloadWhenIdle in ./common/lazyView). The two evidence ledgers and recharts
// are reachable only through these views, so they no longer load on the hub.

import type { ComponentType, ReactNode } from 'react';
import { PageShell, type PageShellBreadcrumb } from './common/PageShell';
import { ViewLoading, lazyView } from './common/lazyView';

// ── Full-page views ──
//
// While a page's chunk downloads, its chrome is already there: the accent
// strip, the header with the logo, the breadcrumb the route already knows and
// the header's own controls, around a loading indicator in <main>. The page
// then arrives inside a frame that did not move, instead of the whole window
// blanking to a spinner and the header appearing with the content. PageShell
// is the one piece of a page kept in the entry bundle for this (the logo and
// the header's stylesheet were there already, for the hub and the explorer).

interface PageProps {
  onHome?: () => void;
  headerRight?: ReactNode;
}

function lazyPage<P extends PageProps>(
  load: () => Promise<ComponentType<P>>,
  crumbs: (props: P) => readonly PageShellBreadcrumb[],
  shell: { fill?: boolean; label?: string } = {},
) {
  return lazyView<P>(load, (props) => (
    <PageShell onHome={props.onHome ?? (() => {})} breadcrumbs={crumbs(props)} fill={shell.fill} headerRight={props.headerRight}>
      <ViewLoading label={shell.label} />
    </PageShell>
  ));
}

export const SearchPage = lazyPage(
  () => import('./search/SearchPage').then((m) => m.SearchPage),
  ({ query }) => (query.trim()
    ? [{ label: 'Search' }, { label: query.trim(), current: true, maxWidth: 280 }]
    : [{ label: 'Search', current: true }]),
);
export const GeneReport = lazyPage(
  () => import('./crossdataset/GeneReport').then((m) => m.GeneReport),
  ({ gene }) => [{ label: 'Gene page' }, { label: gene, current: true }],
  { fill: true },
);
export const PathwayReport = lazyPage(
  () => import('./crossdataset/PathwayReport').then((m) => m.PathwayReport),
  ({ pathway }) => [{ label: 'Pathway report' }, { label: pathway, current: true, maxWidth: 360 }],
  { fill: true },
);
export const DatasetLibrary = lazyPage(
  () => import('./library/DatasetLibrary').then((m) => m.DatasetLibrary),
  () => [{ label: 'Dataset library', current: true }],
  { fill: true },
);
// The tracker draws its own chrome (CSS-driven, like the hub's), so it keeps
// the plain placeholder.
export const DatasetTrackerView = lazyView(() => import('./dataset-tracker/DatasetTrackerView').then((m) => m.DatasetTrackerView));
export const MethodologyView = lazyPage(
  () => import('./methodology/MethodologyView').then((m) => m.MethodologyView),
  () => [{ label: 'Methods & statistics', current: true }],
);
export const VerificationView = lazyPage(
  () => import('./verification/VerificationView').then((m) => m.VerificationView),
  () => [{ label: 'Data verification', current: true }],
);
export const NomenclatureView = lazyPage(
  () => import('./nomenclature/NomenclatureView').then((m) => m.NomenclatureView),
  () => [{ label: 'Gene nomenclature', current: true }],
  { fill: true },
);
export const CompareSetView = lazyPage(
  () => import('./compareset/CompareSetView').then((m) => m.CompareSetView),
  () => [{ label: 'Compare set', current: true }],
  { fill: true },
);
// Through lazyView like the rest, so a chunk that failed to download loads
// again on the error boundary's retry (React.lazy alone caches the failure).
export const ExpressionSurveyView = lazyPage(
  () => import('./expression-survey/ExpressionSurveyView').then((m) => m.ExpressionSurveyView),
  () => [{ label: 'Expression survey', current: true }],
  { label: 'Opening expression survey…' },
);

// ── Explorer tabs and panels ──
export const GeneExplorerTab = lazyView(() => import('./gene-explorer/GeneExplorerTab').then((m) => m.GeneExplorerTab));
export const PathwayExplorerTab = lazyView(() => import('./pathway-explorer/PathwayExplorerTab').then((m) => m.PathwayExplorerTab));
export const CompareTab = lazyView(() => import('./compare/CompareTab').then((m) => m.CompareTab));
export const CircadianTab = lazyView(() => import('./circadian/CircadianTab').then((m) => m.CircadianTab));
export const QCTab = lazyView(() => import('./qc/QCTab').then((m) => m.QCTab));
export const ChangelogTab = lazyView(() => import('./changelog/ChangelogTab').then((m) => m.ChangelogTab));
// A modal and a disclosure body: nothing to hold their place while they load.
export const DatasetInfoPanel = lazyView(() => import('./common/DatasetInfoPanel').then((m) => m.DatasetInfoPanel), null);
export const DatasetVerificationContext = lazyView(
  () => import('./common/DatasetVerificationContext').then((m) => m.DatasetVerificationContext), null,
);

const ALL_VIEWS = [
  SearchPage, GeneReport, PathwayReport, DatasetLibrary, DatasetTrackerView, MethodologyView, VerificationView,
  NomenclatureView, CompareSetView, ExpressionSurveyView, GeneExplorerTab, PathwayExplorerTab, CompareTab, CircadianTab, QCTab,
  ChangelogTab, DatasetInfoPanel, DatasetVerificationContext,
];

/** Load every view chunk, so a test can render App and query it synchronously. */
export function preloadAppViews(): Promise<unknown> {
  return Promise.all(ALL_VIEWS.map((view) => view.preload()));
}
