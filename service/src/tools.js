export function wireSpecs(tools) {
    return tools.map(({ name, description, input_schema }) => ({
        name,
        description,
        input_schema,
    }));
}
export function renamed(tools, from, to) {
    if (from === to)
        return tools;
    const rx = new RegExp(`\\b${from}(\\w+)`, 'g');
    return tools.map((t) => ({
        ...t,
        name: t.name.startsWith(from) ? to + t.name.slice(from.length) : t.name,
        description: t.description.replace(rx, `${to}$1`),
    }));
}
