<script setup lang="ts">
import type {
  DataForSeoLanguageDto,
  DataForSeoLocationDto,
} from "~~/shared/types/dataforseo";

const props = withDefaults(
  defineProps<{
    /** "row" puts country, region and language side by side from `sm` up. */
    layout?: "stack" | "row";
    /** Shows only the country and region, or only the language. */
    only?: "location" | "language";
    /** Shows the language before the region field. */
    languageFirst?: boolean;
    regionLabel?: string;
    /** Muted word at the right of the region label, e.g. "optional". */
    regionHint?: string;
  }>(),
  {
    layout: "stack",
    only: undefined,
    regionLabel: undefined,
    regionHint: undefined,
  },
);
const showLocation = computed(() => props.only !== "language");
const showLanguage = computed(() => props.only !== "location");

const locationCode = defineModel<number | null>("locationCode", {
  default: null,
});
const languageCode = defineModel<string | null>("languageCode", {
  default: null,
});

const { data: countriesData } = await useAsyncData(
  "dataforseo-countries",
  () =>
    $fetch<{ countries: DataForSeoLocationDto[] }>(
      "/api/dataforseo/locations/countries",
      import.meta.server ? { headers: useRequestHeaders(["cookie"]) } : {},
    ),
  { default: () => ({ countries: [] }) },
);
const { data: languagesData } = await useAsyncData(
  "dataforseo-languages",
  () =>
    $fetch<{ languages: DataForSeoLanguageDto[] }>(
      "/api/dataforseo/languages",
      import.meta.server ? { headers: useRequestHeaders(["cookie"]) } : {},
    ),
  { default: () => ({ languages: [] }) },
);

const countries = computed(() => countriesData.value?.countries ?? []);
const languages = computed(() => languagesData.value?.languages ?? []);

const selectedCountry = computed(
  () =>
    countries.value.find((c) => c.locationCode === locationCode.value) ?? null,
);

// The country dropdown always reflects a country-level location code; once a
// region/city is picked, locationCode points at that row instead but the
// dropdown keeps showing its parent country (derived from the search result).
const selectedCountryIso = ref<string | null>(null);
const countrySearch = ref("");
watch(
  selectedCountry,
  (country) => {
    if (country) {
      selectedCountryIso.value = country.countryIsoCode;
      countrySearch.value = country.locationName;
    }
  },
  { immediate: true },
);
const filteredCountries = computed(() => {
  const q = countrySearch.value.trim().toLowerCase();
  if (!q) return countries.value;
  return countries.value.filter((c) =>
    c.locationName.toLowerCase().includes(q),
  );
});

const selectedLanguage = computed(
  () =>
    languages.value.find((l) => l.languageCode === languageCode.value) ?? null,
);
const languageSearch = ref("");
watch(
  selectedLanguage,
  (language) => {
    if (language) languageSearch.value = language.languageName;
  },
  { immediate: true },
);
const filteredLanguages = computed(() => {
  const q = languageSearch.value.trim().toLowerCase();
  if (!q) return languages.value;
  return languages.value.filter((l) =>
    l.languageName.toLowerCase().includes(q),
  );
});

const regionSearch = ref("");
const regionResults = ref<DataForSeoLocationDto[]>([]);
const regionSearchLoading = ref(false);
let regionSearchDebounce: ReturnType<typeof setTimeout> | undefined;

// If the saved locationCode points at a region/city (not present in the
// country list), resolve its parent country + name so the fields aren't
// left blank on load.
watch(
  [locationCode, countries],
  async ([code, countryList]) => {
    if (!showLocation.value) return;
    if (code == null || countryList.length === 0) return;
    if (countryList.some((c) => c.locationCode === code)) return;
    if (regionSearch.value.trim()) return;
    const { location } = await $fetch<{
      location: DataForSeoLocationDto | null;
    }>(`/api/dataforseo/locations/${code}`);
    if (!location) return;
    const country = countryList.find(
      (c) => c.countryIsoCode === location.countryIsoCode,
    );
    if (country) {
      selectedCountryIso.value = country.countryIsoCode;
      countrySearch.value = country.locationName;
    }
    regionSearch.value = formatLocationName(location.locationName);
  },
  { immediate: true },
);

watch(regionSearch, (q) => {
  if (regionSearchDebounce) clearTimeout(regionSearchDebounce);
  if (!selectedCountryIso.value || q.trim().length < 2) {
    regionResults.value = [];
    return;
  }
  regionSearchDebounce = setTimeout(async () => {
    regionSearchLoading.value = true;
    try {
      const result = await $fetch<{ locations: DataForSeoLocationDto[] }>(
        "/api/dataforseo/locations/search",
        { query: { countryCode: selectedCountryIso.value, q } },
      );
      regionResults.value = result.locations;
    } finally {
      regionSearchLoading.value = false;
    }
  }, 250);
});

function selectCountry(countryLocationCode: number) {
  const country = countries.value.find(
    (c) => c.locationCode === countryLocationCode,
  );
  if (!country) return;
  selectedCountryIso.value = country.countryIsoCode;
  countrySearch.value = country.locationName;
  locationCode.value = country.locationCode;
  languageCode.value = country.defaultLanguageCode;
  regionSearch.value = "";
  regionResults.value = [];
}

function selectLanguage(language: DataForSeoLanguageDto) {
  languageCode.value = language.languageCode;
  languageSearch.value = language.languageName;
}

function selectRegion(location: DataForSeoLocationDto) {
  locationCode.value = location.locationCode;
  languageCode.value = location.defaultLanguageCode;
  regionSearch.value = formatLocationName(location.locationName);
  regionResults.value = [];
}

/** Back to the whole country; the language stays as picked. */
function clearRegion() {
  const country = countries.value.find(
    (c) => c.countryIsoCode === selectedCountryIso.value,
  );
  if (country) locationCode.value = country.locationCode;
  regionSearch.value = "";
  regionResults.value = [];
}

const hasRegion = computed(
  () => locationCode.value !== null && !selectedCountry.value,
);

function formatLocationName(name: string) {
  return name.replaceAll(",", ", ");
}
</script>

<template>
  <div
    :class="
      props.layout === 'row'
        ? 'grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]'
        : 'space-y-3'
    "
  >
    <div v-if="showLocation" class="space-y-1.5">
      <Label>{{ $t("detail.location.country") }}</Label>
      <Combobox
        :model-value="undefined"
        :open-on-click="true"
        :open-on-focus="true"
        :ignore-filter="true"
      >
        <ComboboxAnchor>
          <ComboboxInput
            :model-value="countrySearch"
            :placeholder="$t('detail.location.chooseCountry')"
            class="w-full"
            @input="countrySearch = ($event.target as HTMLInputElement).value"
          />
        </ComboboxAnchor>
        <ComboboxContent>
          <ComboboxEmpty v-if="filteredCountries.length === 0">
            {{ $t("detail.location.noHits") }}
          </ComboboxEmpty>
          <ComboboxItem
            v-for="country in filteredCountries"
            :key="country.locationCode"
            :value="country.locationCode"
            @select="() => selectCountry(country.locationCode)"
          >
            {{ country.locationName }}
          </ComboboxItem>
        </ComboboxContent>
      </Combobox>
    </div>

    <div
      v-if="showLocation && selectedCountryIso"
      class="space-y-1.5"
      :class="props.languageFirst ? 'order-last' : ''"
    >
      <div class="flex justify-between gap-2">
        <Label>{{ props.regionLabel ?? $t("detail.location.region") }}</Label>
        <span v-if="props.regionHint" class="text-[13px] text-fg-3">{{
          props.regionHint
        }}</span>
      </div>
      <Combobox
        :model-value="undefined"
        :open-on-click="true"
        :open-on-focus="true"
        :ignore-filter="true"
      >
        <ComboboxAnchor>
          <ComboboxInput
            :model-value="regionSearch"
            :placeholder="$t('detail.location.regionPlaceholder')"
            class="w-full"
            @input="regionSearch = ($event.target as HTMLInputElement).value"
          />
          <button
            v-if="hasRegion"
            type="button"
            class="grid size-7 shrink-0 cursor-pointer place-items-center rounded-md text-fg-3 hover:text-fg focus-visible:outline-2 focus-visible:outline-ring"
            :aria-label="$t('detail.location.clearRegion')"
            @click="clearRegion"
          >
            <Icon name="lucide:x" class="size-4" aria-hidden="true" />
          </button>
        </ComboboxAnchor>
        <ComboboxContent v-if="regionSearch.trim().length >= 2">
          <ComboboxEmpty
            v-if="!regionSearchLoading && regionResults.length === 0"
          >
            {{ $t("detail.location.noHits") }}
          </ComboboxEmpty>
          <ComboboxItem
            v-for="location in regionResults"
            :key="location.locationCode"
            :value="location.locationCode"
            @select="() => selectRegion(location)"
          >
            {{ formatLocationName(location.locationName) }}
          </ComboboxItem>
        </ComboboxContent>
      </Combobox>
    </div>

    <div v-if="showLanguage" class="space-y-1.5">
      <Label>{{ $t("detail.location.language") }}</Label>
      <Combobox
        :model-value="undefined"
        :open-on-click="true"
        :open-on-focus="true"
        :ignore-filter="true"
      >
        <ComboboxAnchor>
          <ComboboxInput
            :model-value="languageSearch"
            :placeholder="$t('detail.location.chooseLanguage')"
            class="w-full"
            @input="languageSearch = ($event.target as HTMLInputElement).value"
          />
        </ComboboxAnchor>
        <ComboboxContent>
          <ComboboxEmpty v-if="filteredLanguages.length === 0">
            {{ $t("detail.location.noHits") }}
          </ComboboxEmpty>
          <ComboboxItem
            v-for="language in filteredLanguages"
            :key="language.languageCode"
            :value="language.languageCode"
            @select="() => selectLanguage(language)"
          >
            {{ language.languageName }}
          </ComboboxItem>
        </ComboboxContent>
      </Combobox>
    </div>
  </div>
</template>
