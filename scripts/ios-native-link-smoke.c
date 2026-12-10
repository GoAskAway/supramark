/* Force the linker to load every native adapter and the Graphviz bridge. */
#include "../crates/supramark-markdown/packages/native/include/supramark_markdown.h"
#include "../crates/d2-little/packages/native/include/supramark_d2.h"
#include "../crates/mermaid-little/packages/native/include/supramark_mermaid.h"
#include "../crates/plantuml-little/packages/native/include/supramark_plantuml.h"
#include "../crates/graphviz-anywhere/capi/graphviz_api.h"

static void *volatile required_symbols[] = {
    (void *)&supramark_markdown_parse_json,
    (void *)&supramark_d2_render,
    (void *)&supramark_mermaid_render,
    (void *)&supramark_plantuml_render,
    (void *)&gv_render,
};

int main(void) {
    for (unsigned i = 0; i < sizeof(required_symbols) / sizeof(required_symbols[0]); i++) {
        if (!required_symbols[i]) return 1;
    }
    return 0;
}
