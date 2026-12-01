interface SearchableStar {
  id: string;
  name: string;
  displayName: string;
}

interface RankedStar<T extends SearchableStar> {
  star: T;
  fieldPriority: number;
  matchPosition: number;
}

export function findStarSearchMatches<T extends SearchableStar>(
  stars: readonly T[],
  query: string,
  limit = 8
): T[] {
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery || limit <= 0) return [];

  const matches: RankedStar<T>[] = [];

  for (const star of stars) {
    const displayNameMatch = star.displayName
      .toLocaleLowerCase()
      .indexOf(normalizedQuery);
    const originalNameMatch = star.name
      .toLocaleLowerCase()
      .indexOf(normalizedQuery);
    const idMatch = star.id.toLocaleLowerCase().indexOf(normalizedQuery);

    if (displayNameMatch >= 0) {
      matches.push({
        star,
        fieldPriority: 0,
        matchPosition: displayNameMatch,
      });
    } else if (originalNameMatch >= 0) {
      matches.push({
        star,
        fieldPriority: 1,
        matchPosition: originalNameMatch,
      });
    } else if (idMatch >= 0) {
      matches.push({ star, fieldPriority: 2, matchPosition: idMatch });
    }
  }

  matches.sort(
    (a, b) =>
      a.fieldPriority - b.fieldPriority ||
      a.matchPosition - b.matchPosition ||
      a.star.displayName.localeCompare(b.star.displayName, undefined, {
        sensitivity: 'base',
        numeric: true,
      }) ||
      a.star.id.localeCompare(b.star.id, undefined, { numeric: true })
  );

  return matches.slice(0, limit).map(({ star }) => star);
}
