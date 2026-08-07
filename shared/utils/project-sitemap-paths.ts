export type ProjectSitemapPathRow = {
  cuid: string;
  url: string;
};

type Uint64Bytes = [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
];

const FNV_OFFSET_BASIS_BYTES: Uint64Bytes = [
  0x25, 0x23, 0x22, 0x84, 0xe4, 0x9c, 0xf2, 0xcb,
];
const FNV_PRIME_BYTES: Uint64Bytes = [
  0xb3, 0x01, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00,
];

function multiplyUint64Bytes(
  left: Uint64Bytes,
  right: Uint64Bytes,
): Uint64Bytes {
  const product: Uint64Bytes = [0, 0, 0, 0, 0, 0, 0, 0];

  for (let leftIndex = 0; leftIndex < 8; leftIndex++) {
    for (let rightIndex = 0; rightIndex + leftIndex < 8; rightIndex++) {
      const productIndex = leftIndex + rightIndex;
      product[productIndex] =
        product[productIndex]! + left[leftIndex]! * right[rightIndex]!;
    }
  }

  for (let index = 0; index < 8; index++) {
    const carry = product[index]! >> 8;
    product[index] = product[index]! & 0xff;

    if (index < 7) {
      product[index + 1] = product[index + 1]! + carry;
    }
  }

  return product;
}

function fnv1a64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let hash: Uint64Bytes = [...FNV_OFFSET_BASIS_BYTES];

  for (const byte of bytes) {
    hash[0] = hash[0] ^ byte;
    hash = multiplyUint64Bytes(hash, FNV_PRIME_BYTES);
  }

  return hash
    .slice()
    .reverse()
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function projectSitemapCuid(projectId: string, sitemapUrl: string) {
  return `sitemap-${fnv1a64(`${projectId}:${sitemapUrl}`)}`;
}

export function projectSitemapPath(
  projectId: string,
  sitemap: ProjectSitemapPathRow,
) {
  if (!sitemap.cuid) {
    throw new Error(
      "Sitemap CUID is required to build a project sitemap path.",
    );
  }

  return `/project/${projectId}/onpage/sitemaps/${encodeURIComponent(sitemap.cuid)}`;
}
