// 匹配「触发词」或「触发词 + 任意空白（空格 / 换行 / 全角空格）+ 内容」，不区分大小写
// 返回触发词后的内容（无内容为空串），未命中返回 null
export function stripPrefix(text: string, trigger: string): string | null {
  if (text.slice(0, trigger.length).toLowerCase() !== trigger.toLowerCase()) return null;
  const rest = text.slice(trigger.length);
  return rest === '' || /^\s/.test(rest) ? rest.trim() : null;
}

// 命中时把触发词换成 replacement，并统一以单个空格分隔（SDK 按空格解析斜杠命令名）
export function replacePrefix(text: string, trigger: string, replacement: string): string | null {
  const rest = stripPrefix(text, trigger);
  if (rest === null) return null;
  return rest ? `${replacement} ${rest}` : replacement;
}
