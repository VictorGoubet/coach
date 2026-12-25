/** What Garmin's figures are in, from the official description of its API. Covers every activity it knows, whatever the sport. */
const BY_UNIT: Record<string, string> = {
  "m": `
    averageDepth averageElevationGain averageStrokeDistance avgDistanceToMaxSpeed avgElevation avgStepLength
    distance distancePerStroke elevationGain elevationLoss impactLoad maxDepth maxDistance
    maxDistanceWithPrecision maxElevation maxElevationGain maxStepLength minElevation stepSpeedLoss
    strokeDistance swimStraightnessExtraDistance targetDistance totalAscent`,
  "s": `
    avgReactionTime bottomTime duration elapsedDuration fastestSplit_100 fastestSplit_1000
    fastestSplit_10000 fastestSplit_1500 fastestSplit_1508 fastestSplit_1609 fastestSplit_21098
    fastestSplit_400 fastestSplit_40000 fastestSplit_42195 fastestSplit_457 fastestSplit_5000
    fastestSplit_750 fastestSplit_91 fastestSplit_914 gainSolarActivityTime hrTimeInZone_1 hrTimeInZone_2
    hrTimeInZone_3 hrTimeInZone_4 hrTimeInZone_5 longestPoolApneaInterval maxBottomTime maxDuration
    minActivityLapDuration minReactionTime movingDuration poolApneaBreathHoldDuration powerTimeInZone_1
    powerTimeInZone_2 powerTimeInZone_3 powerTimeInZone_4 powerTimeInZone_5 powerTimeInZone_6
    powerTimeInZone_7 seatedTime standingTime surfaceInterval targetDuration`,
  "m/s": `
    averageMovingSpeed averageSpeed avgElapsedDurationVerticalSpeed avgGradeAdjustedSpeed avgMaxSpeed
    avgVerticalSpeed lactateThresholdSpeed maxSpeed maxVerticalSpeed targetAverageSpeed
    weightedMeanBestFiveMaxSpeedOverTenSeconds`,
  "kcal": `
    bmrCalories calories caloriesConsumed caloriesEstimated packWeightCalories totalWork`,
  "bpm": `
    averageHR lactateThresholdBpm lactateThresholdHeartRate maxHR minHR recoveryHeartRate`,
  "steps/min": `
    averageRunCadence averageRunningCadenceInStepsPerMinute avgDoubleCadence avgFractionalCadence
    avgStepFrequency maxDoubleCadence maxFractionalCadence maxLapAvgRunCadence maxRunCadence
    maxRunningCadenceInStepsPerMinute maxStepFrequency`,
  "rpm": `
    averageBikeCadence averageBikingCadenceInRevPerMinute averageSeatedCadence averageStandingCadence
    maxBikeCadence maxBikingCadenceInRevPerMinute maxSeatedCadence maxStandingCadence`,
  "strokes/min": `
    averageStrokeCadence averageSwimCadence averageSwimCadenceInStrokesPerMinute avgStrokeCadence
    avgWheelchairCadence maxStrokeCadence maxSwimCadence maxSwimCadenceInStrokesPerMinute
    maxWheelchairCadence strokeCadence`,
  "°C": `
    averageTemperature maxTemperature minTemperature`,
  "W": `
    averagePower averagePowerTarget averageSeatedPower averageStandingPower avgPower avgSeatedPower
    avgStandingPower directFunctionalThresholdPower functionalThresholdPower max20MinPower maxAvgPower_1
    maxAvgPower_10 maxAvgPower_120 maxAvgPower_1200 maxAvgPower_1800 maxAvgPower_18000 maxAvgPower_2
    maxAvgPower_20 maxAvgPower_30 maxAvgPower_300 maxAvgPower_3600 maxAvgPower_5 maxAvgPower_60
    maxAvgPower_600 maxAvgPower_7200 maxFtp maxPower maxPowerTwentyMinutes maxSeatedPower maxStandingPower
    minPower normPower normalizedPower`,
  "ms": `
    avgGroundContactTime avgStanceTime groundContactTime minStanceTime`,
  "cm": `
    avgDepth avgStepSpeedLoss avgStrideLength avgStrokeDistance avgVerticalOscillation poolLength
    strideLength verticalOscillation`,
  "ml": `
    waterConsumed waterEstimated`,
  "breaths/min": `
    avgRespirationRate maxRespirationRate minRespirationRate`,
  "min": `
    moderateIntensityMinutes vigorousIntensityMinutes`,
  "reps/min": `
    avgJumpRopeCadence maxJumpRopeCadence`,
  "%": `
    avgSpo2 avgStanceTimePercent avgStepSpeedLossPercent maxSpo2 minSpo2 stepSpeedLossPercent
    surfaceTypeUnpavedPercentage`,
  "g": `
    avgPackWeight beginPackWeight carbonOffset maxPackWeight`,
  "N": `
    avgForce maxForce normalizedForce`,
  "cm/ms": `
    getlactateThresholdSpeed`,
};

export const UNITS = new Map(
  Object.entries(BY_UNIT).flatMap(([unit, names]) => names.trim().split(/\s+/).map((name) => [name, unit] as const)),
);

/** The list of activities uses other units than the detail of one activity for these. */
export const LIST_UNITS = new Map([...UNITS, ["maxDepth", "cm"], ["surfaceInterval", "ms"], ["caloriesEstimated", "kJ"], ["caloriesConsumed", "kJ"]]);
export const SET_UNITS = new Map([["volume", "g"], ["maxWeight", "g"], ["duration", "ms"], ["peakPower", "W"], ["concentricMeanVelocity", "cm/ms"]]);
