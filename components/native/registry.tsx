import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import PricingPage from "./PricingPage";
import ProPage from "./ProPage";
import EmployeeScheduleTemplatePage from "./EmployeeScheduleTemplatePage";
import HowToMakeAWorkSchedulePage from "./HowToMakeAWorkSchedulePage";
import ShiftScheduleMakerPage from "./ShiftScheduleMakerPage";
import TwoTwoThreeShiftSchedulePage from "./TwoTwoThreeShiftSchedulePage";
import EmployeeAvailabilityScheduleMakerPage from "./EmployeeAvailabilityScheduleMakerPage";
import PrivacyPage from "./PrivacyPage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/employee-schedule-maker-pro/": ProPage,
  "/employee-schedule-template/": EmployeeScheduleTemplatePage,
  "/how-to-make-a-work-schedule/": HowToMakeAWorkSchedulePage,
  "/shift-schedule-maker/": ShiftScheduleMakerPage,
  "/2-2-3-shift-schedule/": TwoTwoThreeShiftSchedulePage,
  "/employee-availability-schedule-maker/": EmployeeAvailabilityScheduleMakerPage,
  "/privacy/": PrivacyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
};

