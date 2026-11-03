/** Recognized non-transaction wording, matched against complete source regions. */
export function regulatoryFooterStart(lines: readonly string[]): number | null {
  const start = lines.findIndex((text) =>
    / is a company registered in England No\. \d+\. Registered Office:/.test(
      text,
    ),
  );
  if (start < 0) return null;
  const text = lines.slice(start).join(" ");
  if (/[£€$]|\d[\d,]*\.\d{2}\b|\d{1,4}[-/]\d{1,2}[-/]\d{1,4}/.test(text))
    return null;
  return /^.+ is a company registered in England No\. \d+\. Registered Office: .+ is authorised by the Prudential Regulation Authority and regulated by the Financial Conduct Authority and the Prudential Regulation Authority\. Our Financial Services Register number is \d+\.$/.test(
    text,
  )
    ? start
    : null;
}

export function isCompensationInformation(lines: readonly string[]): boolean {
  const text = lines.join(" ");
  // Complete printed boilerplate, not a keyword that could hide an appended table.
  const match =
    /^Important information about compensation arrangements The account\(s\) listed in this statement are eligible for cover under the Financial Services Compensation Scheme \(FSCS\)\. We're covered by the FSCS\. The FSCS compensate depositors if a bank can't meet its financial obligations\. Most depositors – including most individuals and businesses – are covered by the scheme\. We'll give you the FSCS information sheet and exclusions list once a year\. This tells you what is and isn't covered by the FSCS in lots of detail\. The FSCS protects eligible deposits up to £([\d,]+) per person\. The FSCS apply this limit to each person, and to the total combined amount of any money you have with the provider\. For joint accounts, each account holder has a claim to their share separately\. That means that in a joint account held by two eligible depositors, the maximum amount each person could claim is £\1 each \(for a total of £([\d,]+)\)\. For more information about FSCS compensation, head to the FSCS website at www\.FSCS\.org\.uk$/.exec(
      text,
    );
  return (
    !!match &&
    Number(match[2].replaceAll(",", "")) ===
      2 * Number(match[1].replaceAll(",", ""))
  );
}
