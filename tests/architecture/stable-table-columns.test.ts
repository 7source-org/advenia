import tsParser from "@typescript-eslint/parser";
import { RuleTester } from "eslint";
import { describe, it } from "vitest";
import { stableTableColumns } from "../../eslint/stable-table-columns.mjs";

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
    languageOptions: { parser: tsParser, ecmaVersion: 2024, sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } } },
});
const component = (body: string, columns = "columns") =>
    `function Users({ id, data }) { ${body} return <ClientDataTable columns={${columns}} data={data} />; }`;
const refused = (messageId: string) => (code: string) => ({ code, errors: [{ messageId }] });

tester.run("stable-table-columns", stableTableColumns, {
    valid: [
        `const columns: Column[] = [{ id: "name" }]; ${component("")}`,
        `import { columns } from "./columns"; ${component("")}`,
        component("const columns = useMemo(() => columnsFor(id), [id]);"),
        component("const columns = React.useMemo<Column[]>(() => [{ id }], [id]);"),
        `const all = []; const few = []; ${component("", "id ? all : few")}`,
        // Another table, and other values that are new each time
        "function Report() { const columns = []; return <Table columns={columns} />; }",
        component("const t = useTranslations('Users'); const columns = useMemo(() => [], []); const rows = data.map(t);"),
    ],
    invalid: [
        ...[
            component("const columns = [{ id }];"),
            component("const columns: Column[] = []; if (id) columns.push({ id });"),
            component("const columns = columnsFor(id);"),
            component("const columns = useColumns();"),
            component("let columns = useMemo(() => [], []); columns = [];"),
            // No dependencies: made again each time
            component("const columns = useMemo(() => columnsFor(id));"),
            component("", "[{ id }]"),
            component("", "columnsFor(id)"),
            "function Users({ columns, data }) { return <ClientDataTable columns={columns} data={data} />; }",
            // Each of the three tables
            "function Users({ columns, data }) { return <AddressDataTable columns={columns} data={data} />; }",
            "function Users({ columns, data }) { return <CallbackDataTable columns={columns} data={data} />; }",
            "function Users(props) { return <ClientDataTable {...props} />; }",
        ].map(refused("unstable")),
        ...[
            component("const t = useTranslations('Users'); const columns = useMemo(() => [{ header: t('name') }], [t]);"),
            component("const format = useFormatter(); const columns = useMemo(() => columnsFor(id, format), [id, format]);"),
        ].map(refused("translator")),
    ],
});
