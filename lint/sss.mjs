// The site's own lint rules, loaded by oxlint (.oxlintrc.json's "jsPlugins",
// which oxlint calls alpha: if an oxlint update breaks loading this, the
// lint fails loudly rather than skipping it). Each turns a review finding into
// a check, with a message that says the fix. Tested in tests/unit/lint-rules.test.mjs.

// A true/false argument with a default (`again = true`) is how a function
// used to retry itself once. Every retry goes through twice() instead, so
// they all try exactly once more and refuse alike.
const retryWithTwice = {
  meta: { type: "problem" },
  create(context) {
    return {
      AssignmentPattern(node) {
        const isParam = ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"].includes(node.parent?.type);
        if (isParam && node.right.type === "Literal" && typeof node.right.value === "boolean") {
          context.report({ node, message: "A true/false argument to retry with: run the attempt through twice() from src/retry.ts instead, answering null when it should be tried once more." });
        }
      },
    };
  },
};

// What a recipe's ingredients look like (a list, or { group, items } groups)
// is known in one place, assets/recipe-checks.js, which the Worker shares
// with the build and the pages. The Worker asks it (linksOf, relinked) rather
// than walking ingredients itself.
const recipeShapeInChecks = {
  meta: { type: "problem" },
  create(context) {
    return {
      MemberExpression(node) {
        const name = node.computed ? null : node.property.name;
        if (name === "ingredients" || name === "items") {
          context.report({ node, message: `Reading a recipe's "${name}" here: what ingredients look like is known in assets/recipe-checks.js. Use or add a function there (linksOf, relinked) and test it in tests/unit/recipe-checks.test.mjs.` });
        }
      },
    };
  },
};

export default {
  meta: { name: "sss" },
  rules: { "retry-with-twice": retryWithTwice, "recipe-shape-in-checks": recipeShapeInChecks },
};
