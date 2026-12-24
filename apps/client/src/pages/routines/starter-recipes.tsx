import type {
  StarterRecipe,
  StarterRecipeId,
} from "../../shared/routines/recipes";
import { View } from "nsh";
import {
  Button,
  ChromeText,
  colors,
  focusRing,
  Label,
  row,
} from "../../components";
import { border, control, icon, space, weight } from "../../components/tokens";
import { uiText } from "../../i18n";
import { recipeText, STARTER_RECIPES } from "../../shared/routines/recipes";
import { MonoKubaiIcon } from "./mono-kubai-icon";

// design-value: Prototype v5 .recipe-title Kubai icon size is 16px, chip icon is 14px
const chipIconSize = 14;

function RecipeCard(props: { recipe: StarterRecipe; onPress: () => void }) {
  const c = colors();
  return (
    <View
      testID={`legacy-routine-recipe-card-${props.recipe.id}`}
      role="button"
      accessibilityLabel={recipeText(props.recipe.title)}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: c().selected }}
      focusVisibleStyle={focusRing(c(), "inset")}
      style={{
        flex: 1,
        minWidth: 0,
        padding: space[16],
        borderWidth: border.hair,
        borderColor: c().border,
        backgroundColor: c().canvas,
        gap: space[8],
        cursor: "pointer",
      }}
    >
      <View style={{ ...row, gap: space[8] }}>
        <MonoKubaiIcon name={props.recipe.icon} size={icon.md} tone="ink" />
        <Label
          variant="body"
          tone="ink"
          weight={weight.strong}
          lines={1}
          style={{ flex: 1, minWidth: 0 }}
        >
          {recipeText(props.recipe.title)}
        </Label>
      </View>
      <Label variant="small" tone="muted" lines={2}>
        {recipeText(props.recipe.description)}
      </Label>
    </View>
  );
}

/**
 * Minimalist Starter Recipes grid (Empty State) & quick-start strip (`+ New`) matching Prototype v5.
 * Strict `0px` sharp corners, `1px solid border`, zero drop shadows, monochrome Kubai line icons.
 */
export function StarterRecipes(props: {
  variant: "empty" | "strip";
  phone?: boolean;
  activeId?: StarterRecipeId | null;
  onSelectRecipe: (recipe: StarterRecipe) => void;
  onCreateCustom?: () => void;
}) {
  const c = colors();

  const pairRows = (): StarterRecipe[][] => [
    STARTER_RECIPES.slice(0, 2),
    STARTER_RECIPES.slice(2, 4),
  ];

  return (
    <If
      when={props.variant === "strip"}
      else={
        <View
          testID="legacy-routine-starter-recipes-empty"
          style={{ width: "100%", gap: space[24] }}
        >
          <View
            style={{
              ...row,
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: space[12],
              flexWrap: "wrap",
            }}
          >
            <View style={{ gap: space[4], flex: 1, minWidth: 0 }}>
              <Label
                variant="title"
                tone="ink"
                weight={weight.strong}
                tracking="tight"
              >
                {uiText("autoTitle")}
              </Label>
              <Label variant="body" tone="muted">
                {uiText("autoRecipesEmptySubtitle")}
              </Label>
            </View>
            <If when={props.onCreateCustom}>
              {(onCreate) => (
                <Button
                  label={uiText("newRoutine")}
                  icon="plus"
                  tone="primary"
                  size={props.phone ? control.touch : control.md}
                  onPress={onCreate()}
                />
              )}
            </If>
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
        testID="legacy-routine-starter-recipes-strip"
        style={{ gap: space[8], width: "100%" }}
      >
        <Label variant="caption" tone="muted" weight={weight.strong}>
          {uiText("autoStartFromRecipe")}
        </Label>
        <View style={{ ...row, flexWrap: "wrap", gap: space[8] }}>
          <Each of={STARTER_RECIPES} key={(r) => r.id}>
            {(recipe) => {
              const active = () => props.activeId === recipe().id;
              return (
                <View
                  testID={`legacy-routine-recipe-chip-${recipe().id}`}
                  role="button"
                  accessibilityLabel={recipeText(recipe().title)}
                  accessibilityState={{ selected: active() }}
                  onPress={() => props.onSelectRecipe(recipe())}
                  hoverStyle={
                    active() ? undefined : { backgroundColor: c().selected }
                  }
                  focusVisibleStyle={focusRing(c(), "inset")}
                  style={{
                    ...row,
                    height: control.md,
                    paddingHorizontal: space[8],
                    gap: space[4],
                    borderWidth: border.hair,
                    borderColor: active() ? c().ink : c().border,
                    backgroundColor: active() ? c().selected : c().canvas,
                    cursor: "pointer",
                  }}
                >
                  <ChromeText>
                    <MonoKubaiIcon
                      name={recipe().icon}
                      size={chipIconSize}
                      tone={active() ? "ink" : "mutedInk"}
                    />
                    <Label
                      variant="caption"
                      tone={active() ? "ink" : "mutedInk"}
                      weight={active() ? weight.strong : weight.regular}
                      lines={1}
                    >
                      {recipeText(recipe().title)}
                    </Label>
                  </ChromeText>
                </View>
              );
            }}
          </Each>
        </View>
      </View>
    </If>
  );
}
