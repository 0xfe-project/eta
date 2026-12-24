import type {
  StarterRecipe,
  StarterRecipeId,
} from "../../../shared/routines/recipes";
import { View } from "nsh";
import { uiText } from "../../../i18n";
import { recipeText, STARTER_RECIPES } from "../../../shared/routines/recipes";
import {
  colors,
  focusRing,
  nextElevation,
  nextIconHues,
  row,
} from "../../../shared/theme";
import { border, control, radius, space, weight } from "../../../shared/tokens";
import { KubaiIcon, NextChromeText, NextText } from "../../ui";

function recipeIconColor(
  recipe: StarterRecipe,
  c: ReturnType<typeof colors>,
  isDark: boolean,
): string {
  const hues = nextIconHues(isDark);
  switch (recipe.hue) {
    case "violet":
      return hues.violet;
    case "warning":
      return c().warning;
    case "darkSlate":
      return hues.darkSlate;
    case "teal":
      return hues.teal;
  }
}

function RecipeCard(props: { recipe: StarterRecipe; onPress: () => void }) {
  const c = colors();
  const el = () => nextElevation(c());
  return (
    <View
      testID={`next-auto-recipe-card-${props.recipe.id}`}
      role="button"
      accessibilityLabel={recipeText(props.recipe.title)}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c())}
      style={{
        flex: 1,
        minWidth: 0,
        padding: space[16],
        borderRadius: radius.lg,
        borderCurve: "continuous",
        backgroundColor: el().recessed,
        gap: space[8],
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <KubaiIcon
          name={props.recipe.icon}
          color={recipeIconColor(props.recipe, c, el().isDark)}
        />
        <NextText
          variant="body"
          tone="ink"
          weight={weight.strong}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {recipeText(props.recipe.title)}
        </NextText>
      </View>
      <NextText variant="small" tone="muted" lines={2}>
        {recipeText(props.recipe.description)}
      </NextText>
    </View>
  );
}

/**
 * Starter Recipes grid (Empty State) & compact quick-start strip (`+ New`) matching Prototype v5.
 */
export function StarterRecipes(props: {
  variant: "empty" | "strip";
  phone?: boolean;
  activeId?: StarterRecipeId | null;
  onSelectRecipe: (recipe: StarterRecipe) => void;
}) {
  const c = colors();
  const el = () => nextElevation(c());

  const pairRows = (): StarterRecipe[][] => [
    STARTER_RECIPES.slice(0, 2),
    STARTER_RECIPES.slice(2, 4),
  ];

  return (
    <If
      when={props.variant === "strip"}
      else={
        <View
          testID="next-auto-starter-recipes-empty"
          style={{ width: "100%", gap: space[24] }}
        >
          <View style={{ gap: space[4] }}>
            <NextText
              variant="title"
              tone="ink"
              weight={weight.strong}
              tracking="tight"
            >
              {uiText("autoTitle")}
            </NextText>
            <NextText variant="body" tone="muted">
              {uiText("autoRecipesEmptySubtitle")}
            </NextText>
          </View>

          <If
            when={props.phone}
            else={
              <View style={{ gap: space[12] }}>
                <Each
                  of={pairRows()}
                  key={(group) => group.map((r) => r.id).join(":")}
                >
                  {(pair) => (
                    <View
                      style={{
                        ...row,
                        alignItems: "stretch",
                        gap: space[12],
                      }}
                    >
                      <Each of={pair()} key={(r) => r.id}>
                        {(recipe) => (
                          <RecipeCard
                            recipe={recipe()}
                            onPress={() => props.onSelectRecipe(recipe())}
                          />
                        )}
                      </Each>
                    </View>
                  )}
                </Each>
              </View>
            }
          >
            <View style={{ gap: space[12] }}>
              <Each of={STARTER_RECIPES} key={(r) => r.id}>
                {(recipe) => (
                  <RecipeCard
                    recipe={recipe()}
                    onPress={() => props.onSelectRecipe(recipe())}
                  />
                )}
              </Each>
            </View>
          </If>
        </View>
      }
    >
      <View
        testID="next-auto-starter-recipes-strip"
        style={{ gap: space[8], width: "100%" }}
      >
        <NextText variant="caption" tone="muted" weight={weight.medium}>
          {uiText("autoStartFromRecipe")}
        </NextText>
        <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
          <Each of={STARTER_RECIPES} key={(r) => r.id}>
            {(recipe) => {
              const active = () => props.activeId === recipe().id;
              return (
                <View
                  testID={`next-auto-recipe-chip-${recipe().id}`}
                  role="button"
                  accessibilityLabel={recipeText(recipe().title)}
                  accessibilityState={{ selected: active() }}
                  onPress={() => props.onSelectRecipe(recipe())}
                  hoverStyle={
                    active() ? undefined : { backgroundColor: c().selected }
                  }
                  focusVisibleStyle={focusRing(c())}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[8],
                    gap: space[4],
                    borderRadius: radius.md,
                    borderWidth: el().isDark ? border.hair : 0,
                    borderColor: active() ? el().cardBorder : "transparent",
                    backgroundColor: active() ? el().card : el().recessed,
                    ...(active() ? { boxShadow: [...el().shadow.btn] } : {}),
                    cursor: "pointer",
                  }}
                >
                  <NextChromeText>
                    <KubaiIcon
                      name={recipe().icon}
                      sm
                      color={recipeIconColor(recipe(), c, el().isDark)}
                    />
                    <NextText
                      variant="caption"
                      tone={active() ? "ink" : "mutedInk"}
                      weight={active() ? weight.strong : weight.medium}
                      lines={1}
                    >
                      {recipeText(recipe().title)}
                    </NextText>
                  </NextChromeText>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </If>
  );
}
