# Performance Chart Scale Settings Design

## Goal

Persist the Performance chart scale selection (`Täglich`, `Wöchentlich`, `Monatlich`) in user settings so the selected scale survives page reloads and future visits.

## Approach

Use the existing `user_properties` JSON preference mechanism. Add a typed chart-scale user property key beside the existing selected-metrics keys in `shared/utils/project-performance-chart.ts` and allow it through `server/utils/user-properties.ts`.

The project overview page loads the scale property through `/api/user/properties/:key`, keeps a local pending state, and passes the value to `AppPrototypeTrendChart`. The chart becomes controlled for scale selection through `modelValue` and `update:modelValue`; it still falls back to the current intelligent default when no valid user preference exists.

## Data Flow

1. `/project/:project` loads `PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY`.
2. Invalid or missing values normalize to the existing date-range-derived default.
3. Selecting a new scale updates the chart immediately.
4. The page persists the new value through the existing user property PUT endpoint.
5. The normalized response becomes the local selected scale.

## Error Handling

If the save fails, the chart keeps the user's local selection for the current session and logs the failure, matching the current selected-metrics behavior. A later page load falls back to the last saved value or the computed default.

## Testing

Add focused tests for:

- accepting and normalizing the new user property key;
- falling back from invalid scale values;
- the overview page wiring the property key into fetch/persist flow;
- the trend chart exposing scale as controlled `modelValue` plus `update:modelValue`.
