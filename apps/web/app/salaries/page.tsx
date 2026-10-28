import "./salaries.css";
import React from "react";
import { preload } from "react-dom";
import { createSalaryTrackingRepository, toTorontoDateIso, type SalaryYearView } from "@athena/database";
import { ModulePage } from "../components/module-page";
import { SALARIES_PAGE_HELP_CONTENT } from "../components/page-help-content";
import { withAuthenticatedPageDatabase } from "../../lib/server/owner-database";
import { hasPageHelpSeen } from "../../lib/server/page-help";
import { SalariesManager, type SalarySnapshotPresentation, type SalaryYearPresentation } from "./salaries-manager";
import { buildSalariesHelpSnapshot } from "./presentation";

export const dynamic = "force-dynamic";

interface SalariesSearchParams {
  readonly year?: string | string[];
}

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function presentation(snapshot: SalaryYearView["snapshots"][number]): SalarySnapshotPresentation {
  return {
    id: snapshot.id,
    salaryYearId: snapshot.salaryYearId,
    snapshotOn: snapshot.snapshotOn,
    federalCumulativeMinor: snapshot.federalCumulativeMinor,
    provincialCumulativeMinor: snapshot.provincialCumulativeMinor,
    completedPayNumber: snapshot.completedPayNumber,
    completedPayNumberOverride: snapshot.completedPayNumberOverride,
    rrqContributionYtdMinor: snapshot.rrqContributionYtdMinor,
    note: snapshot.note,
    federalDeltaMinor: snapshot.federalDeltaMinor,
    provincialDeltaMinor: snapshot.provincialDeltaMinor,
    federalProjectedYearEndMinor: snapshot.federalProjectedYearEndMinor,
    provincialProjectedYearEndMinor: snapshot.provincialProjectedYearEndMinor,
  };
}

function yearPresentation(year: SalaryYearView): SalaryYearPresentation {
  const snapshots = year.snapshots.map(presentation);
  return {
    id: year.id,
    taxYear: year.taxYear,
    annualBaseMinor: year.annualBaseMinor,
    status: year.status,
    finalFederalMinor: year.finalFederalMinor,
    payPeriodsPerYearOverride: year.payPeriodsPerYearOverride,
    totalPayPeriods: year.totalPayPeriods,
    paydayAnchorOn: year.paydayAnchorOn,
    note: year.note,
    snapshots,
    latestSnapshot: snapshots.at(-1) ?? null,
    federalCumulativeMinor: year.federalCumulativeMinor,
    provincialCumulativeMinor: year.provincialCumulativeMinor,
    federalProjectedYearEndMinor: year.federalProjectedYearEndMinor,
    provincialProjectedYearEndMinor: year.provincialProjectedYearEndMinor,
    federalVarianceToBaseMinor: year.federalVarianceToBaseMinor,
    rrqContributionTracker: year.rrqContributionTracker,
  };
}

export default async function SalariesPage({ searchParams }: { readonly searchParams?: Promise<SalariesSearchParams> }) {
  preload("/brand/back_7.png", { as: "image" });
  const params = searchParams ? await searchParams : {};
  const currentYear = Number(toTorontoDateIso().slice(0, 4));
  const { data, pageHelpSeen, preferenceScope } = await withAuthenticatedPageDatabase(async (database, user) => {
    const [data, pageHelpSeen] = await Promise.all([
      createSalaryTrackingRepository(database).getPageData(user.owner.id, { currentTaxYear: currentYear, requestedTaxYear: Number(firstValue(params.year)) }),
      hasPageHelpSeen(database, user, SALARIES_PAGE_HELP_CONTENT.pageId),
    ]);
    return { data, pageHelpSeen, preferenceScope: user.authUserId };
  }, { requireTwoFactor: true });
  const { years, availableYears: yearsForSelector, selectedTaxYear: taxYear, hasRrqHistory } = data;
  const selected = data.selectedYear ? yearPresentation(data.selectedYear) : null;
  const salariesHelp = {
    content: SALARIES_PAGE_HELP_CONTENT,
    snapshot: buildSalariesHelpSnapshot({
      salaryYearCount: years.length,
      selectedTaxYear: taxYear,
      currentTaxYear: currentYear,
      hasSelectedYear: selected !== null,
      selectedYearStatus: selected?.status ?? null,
      snapshotCount: selected?.snapshots.length ?? 0,
      hasOfficialFederalTotal: selected?.finalFederalMinor !== null && selected?.finalFederalMinor !== undefined,
      hasRrqObservation: (selected?.rrqContributionTracker.recentEntries.length ?? 0) > 0,
    }),
  };

  return <ModulePage active="Salaries" mainClassName="salaries-page editorial-page-art" eyebrow="Income tracking" title="Salaries" subtitle="A private gross-income ledger for biweekly pay, year-end projections, and finalized federal history." help={salariesHelp} pageHelpSeen={pageHelpSeen}>
    <SalariesManager preferenceScope={preferenceScope} years={years} selectedYear={selected} availableYears={yearsForSelector} selectedTaxYear={taxYear} currentTaxYear={currentYear} hasRrqHistory={hasRrqHistory} />
  </ModulePage>;
}
