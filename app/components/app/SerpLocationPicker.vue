<script setup lang="ts">
import type {
  DataForSeoLanguageDto,
  DataForSeoLocationDto,
} from "~~/shared/types/dataforseo";

const locationCode = defineModel<number | null>("locationCode", {
  default: null,
});
const languageCode = defineModel<string | null>("languageCode", {
  default: null,
});

const { data: countriesData } = await useAsyncData(
  "dataforseo-countries",
  () => $fetch<{ countries: DataForSeoLocationDto[] }>(
    "/api/dataforseo/locations/countries",
  ),
  { default: () => ({ countries: [] }) },
);
const { data: languagesData } = await useAsyncData(
  "dataforseo-languages",
  () => $fetch<{ languages: DataForSeoLanguageDto[] }>(
    "/api/dataforseo/languages",
  ),
  { default: () => ({ languages: [] }) },
);

const countries = computed(() => countriesData.value?.countries ?? []);
const languages = computed(() => languagesData.value?.languages ?? []);

const selectedCountry = computed(() =>
  countries.value.find((c) => c.locationCode === locationCode.value) ?? null,
);

// The country dropdown always reflects a country-level location code; once a
// region/city is picked, locationCode points at that row instead but the
// dropdown keeps showing its parent country (derived from the search result).
const selectedCountryIso = ref<string | null>(null);
watch(
  selectedCountry,
  (country) => {
    if (country) selectedCountryIso.value = country.countryIsoCode;
  },
  { immediate: true },
);

const regionSearch = ref("");
const regionResults = ref<DataForSeoLocationDto[]>([]);
const regionSearchLoading = ref(false);
let regionSearchDebounce: ReturnType<typeof setTimeout> | undefined;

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
  locationCode.value = country.locationCode;
  languageCode.value = country.defaultLanguageCode;
  regionSearch.value = "";
  regionResults.value = [];
}

function selectRegion(location: DataForSeoLocationDto) {
  locationCode.value = location.locationCode;
  languageCode.value = location.defaultLanguageCode;
  regionSearch.value = location.locationName;
  regionResults.value = [];
}
</script>

<template>
  <div class="space-y-3">
    <div class="space-y-1.5">
      <Label>Land</Label>
      <Select
        :model-value="selectedCountryIso ?? undefined"
        @update:model-value="
          (iso) => {
            const country = countries.find((c) => c.countryIsoCode === iso);
            if (country) selectCountry(country.locationCode);
          }
        "
      >
        <SelectTrigger class="w-full">
          <SelectValue placeholder="Land wählen" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="country in countries"
            :key="country.locationCode"
            :value="country.countryIsoCode"
          >
            {{ country.locationName }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <div v-if="selectedCountryIso" class="space-y-1.5">
      <Label>Region / Stadt (optional)</Label>
      <Combobox :model-value="undefined">
        <ComboboxAnchor>
          <ComboboxInput
            v-model="regionSearch"
            placeholder="z. B. Berlin"
            class="w-full"
          />
        </ComboboxAnchor>
        <ComboboxContent v-if="regionSearch.trim().length >= 2">
          <ComboboxEmpty v-if="!regionSearchLoading && regionResults.length === 0">
            Keine Treffer.
          </ComboboxEmpty>
          <ComboboxItem
            v-for="location in regionResults"
            :key="location.locationCode"
            :value="location.locationCode"
            @select="() => selectRegion(location)"
          >
            {{ location.locationName }}
          </ComboboxItem>
        </ComboboxContent>
      </Combobox>
    </div>

    <div class="space-y-1.5">
      <Label>Sprache</Label>
      <Select
        :model-value="languageCode ?? undefined"
        @update:model-value="(v) => (languageCode = v as string)"
      >
        <SelectTrigger class="w-full">
          <SelectValue placeholder="Sprache wählen" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem
            v-for="language in languages"
            :key="language.languageCode"
            :value="language.languageCode"
          >
            {{ language.languageName }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  </div>
</template>
