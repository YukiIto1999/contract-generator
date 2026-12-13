import { compareText } from "./ordering.js";

/** Route segment that one placeholder fills completely */
const placeholderSegment = /^\{[^{}]+\}$/;

/**
 * Placeholder name of a route segment
 * @param segment - One segment of an absolute route template
 * @returns Name inside the braces, or undefined for a literal segment
 */
export function placeholderName(segment: string): string | undefined {
  return placeholderSegment.test(segment) ? segment.slice(1, -1) : undefined;
}

/**
 * Dispatch precedence of two route templates
 *
 * Segments are compared from the left; at the first position where one route has a literal and
 * the other a placeholder, the literal route comes first. Dispatch in this order lets a literal
 * route win every request it matches before a placeholder route whose value domain excludes the
 * literal can see it.
 * @param left - First absolute route template
 * @param right - Second absolute route template
 * @returns Negative when the left route is tried first, positive when the right one is, zero for the same shape
 */
export function compareRoutes(left: string, right: string): number {
  const leftSegments = left.split("/");
  const rightSegments = right.split("/");
  const shared = Math.min(leftSegments.length, rightSegments.length);
  for (let index = 0; index < shared; index++) {
    const leftSegment = leftSegments[index]!;
    const rightSegment = rightSegments[index]!;
    const leftLiteral = placeholderName(leftSegment) === undefined;
    const rightLiteral = placeholderName(rightSegment) === undefined;
    if (leftLiteral !== rightLiteral) return leftLiteral ? -1 : 1;
    if (leftLiteral && leftSegment !== rightSegment) return compareText(leftSegment, rightSegment);
  }
  return leftSegments.length - rightSegments.length;
}
