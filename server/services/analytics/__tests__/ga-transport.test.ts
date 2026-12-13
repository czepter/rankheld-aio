import { describe, expect, it } from "vitest";

import { GA_ORGANIC_CHANNEL, organicChannelFilter } from "../ga-fields";
import {
  buildRunReportBody,
  classifyGaRequestError,
  GaClientError,
  parseRunReportResponse,
} from "../ga-transport";

describe("classifyGaRequestError", () => {
  it("maps Google failures to the codes the jobs react to", () => {
    expect(classifyGaRequestError({ response: { status: 401 } }).code).toBe(
      "AUTH_ERROR",
    );
    expect(
      classifyGaRequestError({
        response: { status: 400, data: { error: "invalid_grant" } },
      }).code,
    ).toBe("AUTH_ERROR");
    expect(classifyGaRequestError({ response: { status: 429 } }).code).toBe(
      "QUOTA_ERROR",
    );
    expect(
      classifyGaRequestError({
        response: {
          status: 400,
          data: { error: { status: "RESOURCE_EXHAUSTED" } },
        },
      }).code,
    ).toBe("QUOTA_ERROR");
    expect(classifyGaRequestError({ response: { status: 403 } }).code).toBe(
      "PERMISSION_ERROR",
    );
    expect(classifyGaRequestError({ response: { status: 404 } }).code).toBe(
      "PROPERTY_NOT_FOUND",
    );
    expect(classifyGaRequestError(new Error("boom")).code).toBe("QUERY_ERROR");
  });

  it("returns a GaClientError unchanged", () => {
    const error = new GaClientError("x", "RATE_LIMIT");
    expect(classifyGaRequestError(error)).toBe(error);
  });
});

describe("buildRunReportBody", () => {
  it("sends the organic filter, limit and offset as the API expects", () => {
    const body = buildRunReportBody({
      startDate: "2026-01-01",
      endDate: "2026-01-31",
      dimensions: ["date"],
      metrics: ["sessions"],
      dimensionFilter: organicChannelFilter,
      limit: 100,
      offset: 200,
    });
    expect(body.limit).toBe("100");
    expect(body.offset).toBe("200");
    expect(body.dateRanges).toEqual([
      { startDate: "2026-01-01", endDate: "2026-01-31" },
    ]);
    expect(JSON.stringify(body.dimensionFilter)).toContain(GA_ORGANIC_CHANNEL);
  });
});

describe("parseRunReportResponse", () => {
  it("reads rows and the notes about sampling, thresholds and the other row", () => {
    const response = parseRunReportResponse({
      rows: [
        {
          dimensionValues: [{ value: "20260105" }],
          metricValues: [{ value: "12" }, { value: "3.5" }],
        },
      ],
      rowCount: 1,
      metadata: {
        dataLossFromOtherRow: true,
        subjectToThresholding: true,
        samplingMetadatas: [{}],
      },
    });
    expect(response.rows).toEqual([
      { dimensions: ["20260105"], metrics: [12, 3.5] },
    ]);
    expect(response.metadata).toMatchObject({
      sampled: true,
      thresholded: true,
      otherRow: true,
    });
  });
});
