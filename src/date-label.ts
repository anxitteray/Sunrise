// Reuse ICU formatters instead of rebuilding one for every calendar cell.
// Format a UTC copy of the LOCAL civil day: labels still follow timezone
// changes without keeping a stale default timezone inside a cached formatter.
type LabelOptions=Pick<Intl.DateTimeFormatOptions,'weekday'|'month'|'year'|'day'|'dateStyle'>;
const formatters=new Map<string,Intl.DateTimeFormat>();
export function dateLabel(date:Date,options:LabelOptions):string {
  const key=JSON.stringify(options);let formatter=formatters.get(key);
  if(!formatter){formatter=new Intl.DateTimeFormat('en',{...options,timeZone:'UTC'});formatters.set(key,formatter);}
  const civil=new Date(0);civil.setUTCFullYear(date.getFullYear(),date.getMonth(),date.getDate());
  return formatter.format(civil);
}
