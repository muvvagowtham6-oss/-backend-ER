import { InfrastructureEvent } from "../infrastructure/infrastructure.model";
import { Locality } from "../localities/locality.model";
import { PriceHistory } from "../localities/price-history.model";

export type Scenario = "low" | "likely" | "high";

function distanceMultiplier(distanceKm: number) {
  if (distanceKm <= 1) return 1;
  if (distanceKm <= 3) return 0.5 + (1 - (distanceKm - 1) / 2) * 0.5;
  if (distanceKm <= 5) return Math.max(0, 0.5 * (5 - distanceKm) / 2);
  return 0;
}

function statusMultiplier(status: string) {
  return { ANNOUNCED: 0.25, APPROVED: 0.5, UNDER_CONSTRUCTION: 0.8, OPENED: 1 }[status] ?? 0;
}

function fadeMultiplier(status: string, completionDate?: Date) {
  if (status !== "OPENED" || !completionDate) return 1;
  const yearsAfterOpening = (Date.now() - completionDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
  if (yearsAfterOpening <= 0) return 1;
  if (yearsAfterOpening >= 3) return 0;
  return 1 - yearsAfterOpening / 3;
}

export async function calculateForecast(localityId: string, amount: number, propertyType: string, horizon: number) {
  const locality = await Locality.findById(localityId);
  if (!locality) return { insufficient: true, reason: "Locality not found" };

  const cityGrowth = process.env.VERIFIED_CITY_GROWTH_PERCENT;
  const history = await PriceHistory.find({
    localityId,
    propertyType,
    verificationStatus: "VERIFIED"
  }).sort({ year: 1, quarter: 1 }).lean();

  if (!cityGrowth || history.length < 8 || !locality.currentPricePerSqft) {
    return {
      insufficient: true,
      reason: "Insufficient verified supporting data",
      locality: locality.name,
      required: "At least 8 verified local observations and a verified city growth index"
    };
  }

  const gCity = Number(cityGrowth) / 100;
  const rates = history.slice(1).map((item, index) => {
    const previous = history[index];
    const elapsedYears = (item.year - previous.year) + (item.quarter - previous.quarter) / 4;
    return elapsedYears > 0
      ? Math.pow(item.averagePricePerSqft / previous.averagePricePerSqft, 1 / elapsedYears) - 1
      : 0;
  }).filter(Number.isFinite);
  const localityGrowth = rates.length
    ? rates.reduce((sum, rate) => sum + rate, 0) / rates.length
    : gCity;
  const momentum = Math.max(-0.02, Math.min(0.02, (localityGrowth - gCity) / 2));

  const infraEvents = await InfrastructureEvent.find({
    locality: localityId,
    verificationStatus: "VERIFIED",
    status: { $in: ["ANNOUNCED", "APPROVED", "UNDER_CONSTRUCTION", "OPENED"] }
  }).lean();

  let infraUplift = 0;
  const drivers: Array<Record<string, unknown>> = [];
  for (const event of infraEvents) {
    const maxWeight = event.projectType === "METRO" ? 0.015
      : event.projectType === "IT_PARK" ? 0.015
      : ["ROAD", "AIRPORT", "RAIL"].includes(event.projectType) ? 0.01
      : ["MALL", "HOSPITAL", "SCHOOL"].includes(event.projectType) ? 0.005 : 0;
    const uplift = maxWeight
      * statusMultiplier(event.status)
      * distanceMultiplier(Number(event.distanceFromLocality ?? 99))
      * fadeMultiplier(event.status, event.expectedCompletionDate ? new Date(event.expectedCompletionDate) : undefined);
    infraUplift += uplift;
    drivers.push({ name: event.name, type: event.projectType, status: event.status, annualUplift: uplift, sourceUrl: event.sourceUrl });
  }
  infraUplift = Math.min(0.04, infraUplift);

  const supplyPenalty = Math.min(0.02, Math.max(0, Number(locality.supplyPressure ?? 0) / 100) * 0.02);
  const likelyAnnual = gCity + infraUplift + momentum - supplyPenalty;

  const mean = rates.length ? rates.reduce((sum, r) => sum + r, 0) / rates.length : 0;
  const variance = rates.length > 1
    ? rates.reduce((sum, r) => sum + Math.pow(r - mean, 2), 0) / (rates.length - 1)
    : 0;
  const volatility = Math.sqrt(variance);
  const lowAnnual = likelyAnnual - Math.max(0.035, Math.min(0.08, volatility));
  const highAnnual = likelyAnnual + Math.max(0.035, Math.min(0.08, volatility));

  const clampRate = (rate: number) => Math.max(-0.25, Math.min(0.25, rate));
  const project = (base: number, rate: number) => {
    const yearly: Array<{ year: number; value: number }> = [];
    let value = base;
    for (let year = 1; year <= horizon; year++) {
      value *= 1 + clampRate(rate);
      yearly.push({ year, value: Math.round(value) });
    }
    return yearly;
  };

  const low = project(amount, clampRate(lowAnnual));
  const likely = project(amount, clampRate(likelyAnnual));
  const high = project(amount, clampRate(highAnnual));
  const annualRent = locality.currentRentPerSqft
    ? (Number(locality.currentRentPerSqft) * 12 * (amount / locality.currentPricePerSqft))
    : null;

  return {
    insufficient: false,
    data: {
      locality: locality.name,
      initialAmount: amount,
      currency: "INR",
      propertyType,
      selectedHorizon: horizon,
      forecast: { low: low.at(-1)?.value ?? amount, likely: likely.at(-1)?.value ?? amount, high: high.at(-1)?.value ?? amount },
      yearlyForecast: Array.from({ length: horizon }, (_, index) => ({
        year: index + 1,
        low: low[index].value,
        likely: likely[index].value,
        high: high[index].value
      })),
      rental: {
        monthlyRent: annualRent ? Math.round(annualRent / 12) : null,
        annualRent: annualRent ? Math.round(annualRent) : null,
        grossYield: annualRent ? Number(((annualRent / amount) * 100).toFixed(2)) : null
      },
      confidence: history.length >= 16 && drivers.length > 0 ? "HIGH" : history.length >= 8 ? "MEDIUM" : "LOW",
      drivers,
      dataSources: [...new Set(history.map(item => item.source).filter(Boolean))],
      modelVersion: "1.0.0",
      lastUpdated: new Date().toISOString()
    }
  };
}
