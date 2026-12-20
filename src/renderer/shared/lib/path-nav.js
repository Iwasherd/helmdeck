// Breadcrumb segments for an absolute POSIX path. Pure.
// breadcrumbs('/a/b') -> [{label:'/',path:'/'},{label:'a',path:'/a'},{label:'b',path:'/a/b'}]
export function breadcrumbs(path) {
  const out = [{ label: '/', path: '/' }];
  let acc = '';
  for (const seg of String(path || '').split('/').filter(Boolean)) {
    acc += '/' + seg;
    out.push({ label: seg, path: acc });
  }
  return out;
}
