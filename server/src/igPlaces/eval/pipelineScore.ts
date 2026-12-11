import { haversineMeters } from '../../trips/geo';
import { canonicalize } from '../textMatch';
import type { EnrichedPlace } from '../types';
import { venue, type Label } from './pipelineFixtures';

export function scorePipeline(actual: readonly EnrichedPlace[], labels: readonly Label[]) {
  const matched = new Set<number>();
  let subjectHits = 0;
  let mentionHits = 0;
  let wrongLocation = 0;
  let categoryHits = 0;
  let locationHits = 0;
  let supported = 0;
  let unexpected = 0;
  for (const item of actual) {
    const nameMatches = labels.map(({ key }, index) => ({ candidate: venue(key), index })).filter(({ candidate }) => {
      const aliases = [candidate.name, ...(candidate.aliases ?? [])].map(canonicalize);
      return aliases.includes(canonicalize(item.name));
    });
    const rightLocation = ({ candidate, index }: (typeof nameMatches)[number]) => {
      if (canonicalize(item.city ?? '') !== canonicalize(candidate.city)) return false;
      if (item.lat == null || item.lng == null) return labels[index]!.unverified === true;
      return !labels[index]!.unverified &&
        haversineMeters({ lat: item.lat, lng: item.lng }, { lat: candidate.point[0], lng: candidate.point[1] }) <= 100;
    };
    const exact = nameMatches.find(({ index, ...match }) => !matched.has(index) &&
      Boolean(labels[index]!.mention) === !item.is_subject && rightLocation({ index, ...match }));
    if (!exact) {
      if (nameMatches.length && !nameMatches.some(rightLocation)) wrongLocation++;
      unexpected++;
      continue;
    }
    matched.add(exact.index);
    if (item.is_subject) subjectHits++; else mentionHits++;
    if (item.category === exact.candidate.category) categoryHits++;
    if (!labels[exact.index]!.unverified) locationHits++;
    if (item.supporting_quote.trim()) supported++;
  }
  const subjects = labels.filter((label) => !label.mention).length;
  const emittedSubjects = actual.filter((place) => place.is_subject).length;
  return {
    subjectHits, subjects, emittedSubjects, mentionHits, categoryHits, locationHits, supported, wrongLocation, unexpected,
    subjectPrecision: emittedSubjects ? subjectHits / emittedSubjects : subjects ? 0 : 1,
    subjectRecall: subjects ? subjectHits / subjects : 1,
    correctEmpty: labels.length === 0 ? actual.length === 0 : null,
  };
}
