import type { MergeDeep } from 'type-fest';
import type { Database as DatabaseGenerated, Json } from './database-generated.types';
import type { DraftedTeamWithPlayers } from './DraftedTeam';
import type { WeeklyWinners } from './Table';

export type { Json } from './database-generated.types';

// Type for the database function that returns teams with players
// This provides proper TypeScript typing for the players field (instead of generic Json)
// Note: weekly_stats removed - calculated client-side now instead of using placeholder values
type DraftedTeamWithPlayerPointsByGameweek = DraftedTeamWithPlayers;

// Override the type for a specific column in a view:
export type Database = MergeDeep<
  DatabaseGenerated,
  {
    public: {
      Functions: {
        get_drafted_teams_by_season: {
          Returns: DraftedTeamWithPlayers[];
        };
        get_drafted_teams_with_player_points_by_gameweek: {
          Returns: DraftedTeamWithPlayerPointsByGameweek[];
        };
        get_weekly_winners: {
          Returns: WeeklyWinners[];
        };
        save_fixture_result: {
          Args: {
            p_fixture_id: number;
            p_home_team_score: number;
            p_away_team_score: number;
            p_player_statistics: Json;
          };
          Returns: undefined;
        };
        get_top_players_by_position: {
          Args: Record<PropertyKey, never>;
          Returns: {
            image: string;
            player_id: number;
            points: number;
            position: number;
            web_name: string;
          }[];
        };
        save_team_submission: {
          Args: {
            p_contact_number: string | null;
            p_edit_key: string | null;
          };
          Returns: {
            edited_count: number;
            total_team_value: number;
          };
        };
      };
      Tables: {
        drafted_teams: {
          Row: {
            total_team_value: number; // Override to make non-nullable
          };
          Insert: {
            total_team_value: number; // Override to make non-nullable for inserts
          };
          Update: {
            total_team_value?: number; // Override to make non-nullable for updates
          };
        };
      };
      Views: {
        player_season_statistics: {
          Row: {
            assists: number;
            clean_sheets: number;
            goals: number;
            player_id: number;
            points: number;
            red_cards: number;
          };
          Relationships: [];
        };
        players_view: {
          Row: {
            assists: number;
            clean_sheets: number;
            code: number;
            cost: number;
            first_name: string;
            goals_scored: number;
            image: string;
            image_large: string;
            is_unavailable: boolean;
            news: string;
            player_id: number;
            total_points: number;
            position: number;
            red_cards: number;
            second_name: string;
            status: string;
            team: number;
            team_name: string;
            team_short_name: string;
            unavailable_for_season: boolean;
            web_name: string;
          };
        };
      };
    };
  }
>;

type PublicSchema = Database[Extract<keyof Database, 'public'>];

export type Tables<
  PublicTableNameOrOptions extends
  | keyof (PublicSchema['Tables'] & PublicSchema['Views'])
  | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof (Database[PublicTableNameOrOptions['schema']]['Tables']
      & Database[PublicTableNameOrOptions['schema']]['Views'])
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? (Database[PublicTableNameOrOptions['schema']]['Tables']
    & Database[PublicTableNameOrOptions['schema']]['Views'])[TableName] extends {
      Row: infer R;
    }
      ? R
      : never
  : PublicTableNameOrOptions extends keyof (PublicSchema['Tables']
    & PublicSchema['Views'])
    ? (PublicSchema['Tables']
      & PublicSchema['Views'])[PublicTableNameOrOptions] extends {
        Row: infer R;
      }
        ? R
        : never
    : never;

export type TablesInsert<
  PublicTableNameOrOptions extends
  | keyof PublicSchema['Tables']
  | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions['schema']]['Tables']
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions['schema']]['Tables'][TableName] extends {
    Insert: infer I;
  }
    ? I
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema['Tables']
    ? PublicSchema['Tables'][PublicTableNameOrOptions] extends {
      Insert: infer I;
    }
      ? I
      : never
    : never;

export type TablesUpdate<
  PublicTableNameOrOptions extends
  | keyof PublicSchema['Tables']
  | { schema: keyof Database },
  TableName extends PublicTableNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicTableNameOrOptions['schema']]['Tables']
    : never = never,
> = PublicTableNameOrOptions extends { schema: keyof Database }
  ? Database[PublicTableNameOrOptions['schema']]['Tables'][TableName] extends {
    Update: infer U;
  }
    ? U
    : never
  : PublicTableNameOrOptions extends keyof PublicSchema['Tables']
    ? PublicSchema['Tables'][PublicTableNameOrOptions] extends {
      Update: infer U;
    }
      ? U
      : never
    : never;

export type Enums<
  PublicEnumNameOrOptions extends
  | keyof PublicSchema['Enums']
  | { schema: keyof Database },
  EnumName extends PublicEnumNameOrOptions extends { schema: keyof Database }
    ? keyof Database[PublicEnumNameOrOptions['schema']]['Enums']
    : never = never,
> = PublicEnumNameOrOptions extends { schema: keyof Database }
  ? Database[PublicEnumNameOrOptions['schema']]['Enums'][EnumName]
  : PublicEnumNameOrOptions extends keyof PublicSchema['Enums']
    ? PublicSchema['Enums'][PublicEnumNameOrOptions]
    : never;

export type { DraftedTeamWithPlayerPointsByGameweek };
